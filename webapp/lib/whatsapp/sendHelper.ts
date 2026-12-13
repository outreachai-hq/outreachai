import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { safeDecrypt } from '@/lib/encryption'
import { ensureUserWaOrg } from './whatsappService'
import { persistWaMessageRecord, sessionService } from './sessionService'

export function normalizeWhatsAppDigits(raw: string | null | undefined): string | null {
  if (!raw) return null
  const withoutJid = raw.replace(/@.+$/, '')
  const digits = withoutJid.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null
  return digits
}

export function buildWaMeUrl(phoneDigits: string, message: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(message)}`
}

export type SmartWhatsAppResult =
  | {
      ok: true
      mode: 'baileys_embedded' | 'external_gateway'
      messageId: string
      chatId: string
      cleanPhone: string
    }
  | {
      ok: false
      fallbackMode: 'wa_me'
      waMeUrl: string
      cleanPhone: string
      chatId: string
      reason: string
    }

/**
 * Sends a WhatsApp message via:
 * 1. User's external `waBaseUrl` gateway (`mf-engine-v2` / remote Docker worker) if configured, OR
 * 2. Built-in embedded Baileys socket (`sessionService`) if a phone is `CONNECTED` in-process, OR
 * 3. Seamless `https://wa.me/<digits>?text=...` Quick-Send fallback on stateless serverless (Vercel).
 */
export async function sendWhatsAppSmart(opts: {
  userId: string
  toPhone: string
  message: string
  quotedMsgId?: string
}): Promise<SmartWhatsAppResult> {
  const cleanPhone = normalizeWhatsAppDigits(opts.toPhone)
  if (!cleanPhone) {
    throw new Error('Invalid WhatsApp phone number (provide 7–15 digits including country code)')
  }
  const chatId = `${cleanPhone}@s.whatsapp.net`

  const [user, org] = await Promise.all([
    prisma.user.findUnique({
      where: { id: opts.userId },
      select: { waApiKey: true, waPhone: true, waBaseUrl: true },
    }),
    ensureUserWaOrg(opts.userId),
  ])

  const externalBaseUrl = user?.waBaseUrl?.trim().replace(/\/$/, '') || null
  const apiKey = (user?.waApiKey ? safeDecrypt(user.waApiKey) : null) || org.apiKey
  const configuredPhone = user?.waPhone?.trim() || null

  // 1. Try external gateway (`mf-engine-v2` or Docker worker) when `waBaseUrl` is explicitly set
  if (externalBaseUrl && apiKey) {
    try {
      const endpoint = opts.quotedMsgId
        ? `${externalBaseUrl}/api/v2/wa/message/reply`
        : `${externalBaseUrl}/api/v2/wa/message/send`
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...(configuredPhone ? { 'x-phone': configuredPhone } : {}),
        },
        body: JSON.stringify({
          chat_id: chatId,
          message: opts.message,
          ...(opts.quotedMsgId ? { quoted_message_id: opts.quotedMsgId } : {}),
        }),
        signal: AbortSignal.timeout(12_000),
      })
      if (res.ok) {
        const json = await res.json().catch(() => ({}))
        const messageId =
          json?.data?.message_id || json?.message_id || `ext_${crypto.randomUUID()}`
        await persistWaMessageRecord({
          unique_id: messageId,
          message_id: messageId,
          chat_id: chatId,
          org_id: org.id,
          org_phone: configuredPhone || 'gateway',
          sender_phone: `${configuredPhone || 'me'}@s.whatsapp.net`,
          sender_name: null,
          body: opts.message,
          message_type: 'chat',
          duration: null,
          timestamp: new Date().toISOString(),
          media_path: null,
          is_deleted: false,
          from_me: true,
          fromMe: true,
          ack: 1,
        })
        return {
          ok: true,
          mode: 'external_gateway',
          messageId,
          chatId,
          cleanPhone,
        }
      }
    } catch {
      // Fall through to embedded Baileys or wa.me fallback
    }
  }

  // 2. Try built-in embedded Baileys socket in-process
  try {
    const res = opts.quotedMsgId
      ? await sessionService.sendReply(
          configuredPhone || 'default',
          chatId,
          opts.message,
          opts.quotedMsgId,
          org.id,
        )
      : await sessionService.sendMessage(
          configuredPhone || 'default',
          chatId,
          opts.message,
          org.id,
        )
    return {
      ok: true,
      mode: 'baileys_embedded',
      messageId: res.message_id,
      chatId,
      cleanPhone,
    }
  } catch (err) {
    return {
      ok: false,
      fallbackMode: 'wa_me',
      waMeUrl: buildWaMeUrl(cleanPhone, opts.message),
      cleanPhone,
      chatId,
      reason:
        err instanceof Error
          ? err.message
          : 'No live WhatsApp QR socket connected — ready to send in 1 click via WhatsApp Web/App.',
    }
  }
}

/**
 * Records a message sent via the 1-Click `wa.me` Web/App launcher into both
 * `wa_chats` / `wa_messages` AND OutreachAI's Unified Inbox (`Conversation` + `Message`).
 */
export async function recordManualWaMeSend(opts: {
  userId: string
  toPhone: string
  leadName?: string | null
  message: string
}) {
  const cleanPhone = normalizeWhatsAppDigits(opts.toPhone)
  if (!cleanPhone) throw new Error('Invalid phone number')
  const org = await ensureUserWaOrg(opts.userId)
  const uniqueId = `wame_${crypto.randomUUID()}`
  const chatId = `${cleanPhone}@s.whatsapp.net`

  await persistWaMessageRecord({
    unique_id: uniqueId,
    message_id: uniqueId,
    chat_id: chatId,
    org_id: org.id,
    org_phone: 'wa.me',
    sender_phone: 'me@s.whatsapp.net',
    sender_name: opts.leadName ?? null,
    body: opts.message,
    message_type: 'chat',
    duration: null,
    timestamp: new Date().toISOString(),
    media_path: null,
    is_deleted: false,
    from_me: true,
    fromMe: true,
    ack: 1,
  })

  return { messageId: uniqueId, chatId, cleanPhone }
}
