import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { safeDecrypt } from '@/lib/encryption'

export const MAX_MEDIA_VAULT_BYTES = 4 * 1024 * 1024 // 4 MB (serverless-safe)

export class MediaVaultTooLargeError extends Error {
  readonly statusCode = 413
  constructor(message = 'Media file exceeds 4 MB vault limit (use an external URL for larger files)') {
    super(message)
    this.name = 'MediaVaultTooLargeError'
  }
}

export type WaMediaKind = 'document' | 'image' | 'ptt' | 'audio' | 'video'

export function inferWaMediaKind(mimeType: string, explicitType?: string | null): WaMediaKind {
  const exp = (explicitType || '').toLowerCase().trim()
  if (exp === 'ptt') return 'ptt'
  if (exp === 'image' || exp === 'audio' || exp === 'video' || exp === 'document') {
    return exp
  }
  const m = (mimeType || '').toLowerCase()
  if (m.startsWith('image/')) return 'image'
  if (m.startsWith('audio/')) return 'audio'
  if (m.startsWith('video/')) return 'video'
  return 'document'
}

export function resolvePublicAppUrl(originHint?: string | null): string {
  const hint = (originHint || '').trim().replace(/\/+$/, '')
  if (hint && /^https?:\/\//i.test(hint)) return hint
  const envUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || '').trim().replace(/\/+$/, '')
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl
  return 'https://outreachai.in'
}

export interface StoredMediaAsset {
  id: string
  accessToken: string
  mediaType: WaMediaKind
  fileName: string
  mimeType: string
  sizeBytes: number
  durationSec: number | null
  transcript: string | null
  publicUrl: string
}

export async function storeMediaAsset(opts: {
  orgId: string
  direction?: 'outbound' | 'inbound'
  mediaType?: string | null
  fileName?: string | null
  mimeType?: string | null
  buffer: Buffer
  durationSec?: number | null
  transcript?: string | null
  originHint?: string | null
}): Promise<StoredMediaAsset> {
  if (!opts.buffer || opts.buffer.byteLength === 0) {
    throw new Error('Media buffer is empty')
  }
  if (opts.buffer.byteLength > MAX_MEDIA_VAULT_BYTES) {
    throw new MediaVaultTooLargeError()
  }

  const mimeType = (opts.mimeType || 'application/octet-stream').trim()
  const mediaType = inferWaMediaKind(mimeType, opts.mediaType)
  const defaultExt =
    mediaType === 'ptt' || mediaType === 'audio'
      ? mimeType.includes('ogg')
        ? 'ogg'
        : mimeType.includes('mp4') || mimeType.includes('m4a')
          ? 'm4a'
          : 'webm'
      : mediaType === 'image'
        ? 'png'
        : mediaType === 'video'
          ? 'mp4'
          : 'pdf'

  const fileName = (opts.fileName || `whatsapp-${mediaType}-${Date.now()}.${defaultExt}`)
    .replace(/[^\w.\- ()]/g, '_')
    .slice(0, 140)

  const accessToken = crypto.randomBytes(18).toString('hex')

  const created = await prisma.wa_media_asset.create({
    data: {
      orgId: opts.orgId,
      accessToken,
      direction: opts.direction || 'outbound',
      mediaType,
      fileName,
      mimeType,
      sizeBytes: opts.buffer.byteLength,
      durationSec: opts.durationSec ?? null,
      dataBase64: opts.buffer.toString('base64'),
      transcript: opts.transcript ?? null,
    },
  })

  const base = resolvePublicAppUrl(opts.originHint)
  const publicUrl = `${base}/api/v2/wa/media/${created.id}/${created.accessToken}`

  return {
    id: created.id,
    accessToken: created.accessToken,
    mediaType,
    fileName: created.fileName,
    mimeType: created.mimeType,
    sizeBytes: created.sizeBytes,
    durationSec: created.durationSec,
    transcript: created.transcript,
    publicUrl,
  }
}

export async function getMediaAssetByToken(id: string, token: string) {
  if (!id || !token) return null
  const asset = await prisma.wa_media_asset.findUnique({ where: { id } })
  if (!asset) return null

  const a = Buffer.from(asset.accessToken)
  const b = Buffer.from(token)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null
  }
  return asset
}

/**
 * If a media URL points to our own PostgreSQL Media Vault (`/api/v2/wa/media/:id/:token`),
 * loads the binary Buffer directly from PostgreSQL without an HTTP round-trip so local/Docker/Worker
 * environments never depend on hairpin NAT or public DNS to send attachments.
 */
export async function resolveVaultBufferFromUrl(url: string): Promise<{
  buffer: Buffer
  mimeType: string
  fileName: string
  mediaType: string
  durationSec: number | null
} | null> {
  const match = url.match(/\/api\/v2\/wa\/media\/([^/?#]+)\/([^/?#]+)/)
  if (!match) return null
  const [, id, token] = match
  const asset = await getMediaAssetByToken(id, token)
  if (!asset) return null
  return {
    buffer: Buffer.from(asset.dataBase64, 'base64'),
    mimeType: asset.mimeType,
    fileName: asset.fileName,
    mediaType: asset.mediaType,
    durationSec: asset.durationSec ?? null,
  }
}

async function resolveTranscriptionApiKeys(
  optsOrOrgId?: string | { orgId?: string | null; userId?: string | null } | null,
): Promise<{ openAiKeys: string[]; geminiKeys: string[] }> {
  let orgId: string | null = null
  let userId: string | null = null

  if (typeof optsOrOrgId === 'string') {
    orgId = optsOrOrgId
  } else if (optsOrOrgId && typeof optsOrOrgId === 'object') {
    orgId = optsOrOrgId.orgId ?? null
    userId = optsOrOrgId.userId ?? null
  }

  if (!userId && orgId) {
    const org = await prisma.wa_org
      .findUnique({ where: { id: orgId }, select: { userId: true } })
      .catch(() => null)
    userId = org?.userId ?? null
  }

  let userOpenAi = ''
  let userGemini = ''
  const lookupUserId = userId || (typeof optsOrOrgId === 'string' ? optsOrOrgId : null)
  if (lookupUserId) {
    const user = await Promise.resolve(
      prisma.user.findUnique({
        where: { id: lookupUserId },
        select: { aiKeyOpenai: true, aiKeyGemini: true },
      }),
    ).catch(() => null)
    userOpenAi = (safeDecrypt(user?.aiKeyOpenai) || '').trim()
    userGemini = (safeDecrypt(user?.aiKeyGemini) || '').trim()
  }

  const envOpenAi = (process.env.OPENAI_API_KEY || '').trim()
  const envGemini = (process.env.GEMINI_API_KEY || '').trim()

  const dedupeValid = (keys: string[]) =>
    keys.filter((k, i, arr) => Boolean(k) && k !== 'placeholder' && arr.indexOf(k) === i)

  return {
    openAiKeys: dedupeValid([userOpenAi, envOpenAi]),
    geminiKeys: dedupeValid([userGemini, envGemini]),
  }
}

/**
 * Auto-transcribes an inbound WhatsApp voice note (`ptt` / `audio`) using OpenAI Whisper
 * or Google Gemini Multimodal Audio — checking both the user's BYOK `aiKeyOpenai` / `aiKeyGemini`
 * (decrypted via `safeDecrypt`) and server environment variables.
 */
export async function transcribeInboundVoiceNote(
  buffer: Buffer,
  mimeType = 'audio/ogg',
  opts?: string | { orgId?: string | null; userId?: string | null } | null,
): Promise<string | null> {
  const cleanMime = mimeType.split(';')[0].trim() || 'audio/ogg'
  const { openAiKeys, geminiKeys } = await resolveTranscriptionApiKeys(opts)

  // 1. Try OpenAI Whisper (user BYOK aiKeyOpenai -> OPENAI_API_KEY)
  for (const openAiKey of openAiKeys) {
    try {
      const ext = cleanMime.includes('mp4') ? 'm4a' : cleanMime.includes('webm') ? 'webm' : 'ogg'
      const form = new FormData()
      const blob = new Blob([new Uint8Array(buffer)], { type: cleanMime })
      form.append('file', blob, `voice-note.${ext}`)
      form.append('model', 'whisper-1')

      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openAiKey}` },
        body: form,
        signal: AbortSignal.timeout(20_000),
      })
      if (res.ok) {
        const json = (await res.json()) as { text?: string }
        const text = json.text?.trim()
        if (text) return text
      }
    } catch {}
  }

  // 2. Try Google Gemini Multimodal Audio (user BYOK aiKeyGemini -> GEMINI_API_KEY)
  for (const geminiKey of geminiKeys) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'Transcribe this WhatsApp voice message verbatim. Return only the spoken words with no extra commentary.',
                  },
                  {
                    inlineData: {
                      mimeType: cleanMime,
                      data: buffer.toString('base64'),
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(20_000),
        },
      )
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
        }
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim()
        if (text) return text
      }
    } catch {}
  }

  return null
}
