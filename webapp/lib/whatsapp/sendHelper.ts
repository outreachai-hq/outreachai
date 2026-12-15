import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg } from './whatsappService'
import { persistWaMessageRecord, sessionService } from './sessionService'
import {
  callingCodeOf,
  defaultWaCountryCode,
  normalizeWhatsAppDigits,
  resolveWhatsAppRecipient,
} from './phone'

export { normalizeWhatsAppDigits }

/** Thrown by the socket layer when a phone number has no WhatsApp account. */
export const NOT_ON_WHATSAPP_RE = /not registered on WhatsApp/i

/**
 * Country code applied to numbers typed without one: the country of the user's own
 * connected WhatsApp number, else WA_DEFAULT_COUNTRY_CODE (default 91).
 */
export async function getUserWaCountryCode(userId: string): Promise<string> {
  const user = await prisma.user
    .findUnique({ where: { id: userId }, select: { waPhone: true } })
    .catch(() => null)
  return callingCodeOf(user?.waPhone) ?? defaultWaCountryCode()
}

export function buildWaMeUrl(
  phoneDigits: string,
  message: string,
  media?: { mediaUrl?: string | null; mediaType?: string | null; mediaFilename?: string | null },
): string {
  let fullText = message || ''
  if (media?.mediaUrl) {
    const label =
      media.mediaType === 'ptt'
        ? '🎙️ Voice Note'
        : media.mediaType === 'image'
          ? '🖼️ Image'
          : '📄 Attachment'
    const suffix = `${label}${media.mediaFilename ? ` (${media.mediaFilename})` : ''}: ${media.mediaUrl}`
    fullText = fullText.trim() ? `${fullText.trim()}\n\n${suffix}` : suffix
  }
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(fullText)}`
}

export async function isPhoneOptedOut(userId: string, phoneDigits: string): Promise<boolean> {
  if (!userId) return false
  const digits = normalizeWhatsAppDigits(phoneDigits)
  if (!digits) return false
  const tail10 = digits.length >= 10 ? digits.slice(-10) : digits

  let optOutRow: unknown = null
  try {
    optOutRow = await prisma.wa_opt_out.findFirst({
      where: {
        userId,
        OR: [
          { phone: digits },
          ...(tail10.length >= 7 ? [{ phone: { endsWith: tail10 } }] : []),
        ],
      },
    })
  } catch {
    optOutRow = null
  }
  if (optOutRow) return true

  let unsubLead: { id: string; status?: string } | null | undefined = null
  try {
    unsubLead = await prisma.lead.findFirst({
      where: {
        leadList: { userId },
        status: 'unsubscribed',
        phone: { contains: tail10 },
      },
      select: { id: true, status: true },
    })
  } catch {
    unsubLead = null
  }

  if (
    unsubLead &&
    (!('status' in unsubLead) ||
      unsubLead.status === undefined ||
      unsubLead.status === 'unsubscribed')
  ) {
    return true
  }

  return false
}

export async function recordWhatsAppOptOut(params: {
  userId: string
  phone: string
  reason?: string
  source?: string
  orgId?: string | null
}): Promise<void> {
  if (!params.userId) return
  const digits = normalizeWhatsAppDigits(params.phone)
  if (!digits) return
  const tail10 = digits.length >= 10 ? digits.slice(-10) : digits

  const resolvedOrgId = params.orgId || (await ensureUserWaOrg(params.userId)).id
  const reason = params.reason || 'STOP'
  const source = params.source || 'inbound_stop'

  await prisma.wa_opt_out.upsert({
    where: {
      orgId_phone: {
        orgId: resolvedOrgId,
        phone: digits,
      },
    },
    create: {
      orgId: resolvedOrgId,
      userId: params.userId,
      phone: digits,
      reason,
      source,
    },
    update: {
      reason,
      source,
    },
  })

  try {
    await prisma.lead.updateMany({
      where: {
        leadList: { userId: params.userId },
        phone: { contains: tail10 },
      },
      data: { status: 'unsubscribed' },
    })
  } catch {}

  try {
    await prisma.wa_broadcast_recipient.updateMany({
      where: {
        phone: { contains: tail10 },
        status: 'pending',
        broadcast: { userId: params.userId },
      },
      data: { status: 'skipped', error: 'Recipient opted out (STOP)' },
    })
  } catch {}
}

export type SmartWhatsAppResult =
  | {
      ok: true
      mode: 'baileys_embedded'
      messageId: string
      chatId: string
      cleanPhone: string
      toDigits?: string
    }
  | {
      ok: false
      fallbackMode: 'wa_me' | 'opted_out'
      waMeUrl: string
      cleanPhone: string
      toDigits?: string
      chatId: string
      reason: string
      error?: string
    }

/**
 * Sends a WhatsApp message 100% natively inside OutreachAI:
 * 1. Enforces global STOP / `wa_opt_out` & `Lead.status === 'unsubscribed'` suppression (unless `bypassOptOut === true`)
 * 2. Built-in Baileys socket (`sessionService`, in-process OR via 24/7 Neon DB Worker Bus) if `CONNECTED`, OR
 * 3. Seamless `https://wa.me/<digits>?text=...` Quick-Send fallback on stateless serverless (Vercel).
 */
export async function sendWhatsAppSmart(opts: {
  userId: string
  toPhone: string
  message: string
  quotedMsgId?: string
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  durationSec?: number | null
  bypassOptOut?: boolean
}): Promise<SmartWhatsAppResult> {
  const countryCode = await getUserWaCountryCode(opts.userId)
  const recipient = resolveWhatsAppRecipient(opts.toPhone, countryCode)
  if (!recipient) {
    throw new Error('Invalid WhatsApp phone number (provide 7–15 digits including country code)')
  }
  // Private-ID and group chats have no phone number: reply to them as-is, with no wa.me fallback.
  const cleanPhone = recipient.digits ?? ''
  const chatId = recipient.jid

  if (!opts.bypassOptOut && cleanPhone) {
    const optedOut = await isPhoneOptedOut(opts.userId, cleanPhone)
    if (optedOut) {
      return {
        ok: false,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        fallbackMode: 'opted_out' as any,
        toDigits: cleanPhone,
        cleanPhone,
        chatId,
        waMeUrl: '',
        error: 'Recipient opted out (STOP)',
        reason: 'Recipient opted out (STOP)',
      }
    }
  }

  const [user, org] = await Promise.all([
    prisma.user.findUnique({
      where: { id: opts.userId },
      select: { waPhone: true },
    }),
    ensureUserWaOrg(opts.userId),
  ])

  const configuredPhone = user?.waPhone?.trim() || null

  try {
    const res = opts.mediaUrl
      ? await sessionService.sendMedia(
          configuredPhone || 'default',
          chatId,
          opts.mediaType || 'document',
          opts.mediaUrl,
          opts.message,
          opts.mediaFilename || undefined,
          org.id,
          opts.durationSec ?? null,
        )
      : opts.quotedMsgId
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
      toDigits: cleanPhone,
    }
  } catch (err) {
    const reason =
      err instanceof Error
        ? err.message
        : 'No live WhatsApp QR socket connected — ready to send in 1 click via WhatsApp Web/App.'
    // A number with no WhatsApp account cannot be reached through wa.me either, and a
    // private-ID / group chat has no number to open: report the failure instead.
    if (NOT_ON_WHATSAPP_RE.test(reason) || !cleanPhone) {
      return {
        ok: false,
        fallbackMode: 'wa_me',
        waMeUrl: '',
        cleanPhone,
        toDigits: cleanPhone,
        chatId,
        reason: cleanPhone
          ? reason
          : `${reason}. This chat has no phone number, so it can only be answered while your WhatsApp phone is connected.`,
        error: reason,
      }
    }
    return {
      ok: false,
      fallbackMode: 'wa_me',
      waMeUrl: buildWaMeUrl(cleanPhone, opts.message, {
        mediaUrl: opts.mediaUrl,
        mediaType: opts.mediaType,
        mediaFilename: opts.mediaFilename,
      }),
      cleanPhone,
      toDigits: cleanPhone,
      chatId,
      reason,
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
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  durationSec?: number | null
}) {
  const cleanPhone = normalizeWhatsAppDigits(opts.toPhone, await getUserWaCountryCode(opts.userId))
  if (!cleanPhone) throw new Error('Invalid phone number')
  const org = await ensureUserWaOrg(opts.userId)
  const uniqueId = `wame_${crypto.randomUUID()}`
  const chatId = `${cleanPhone}@s.whatsapp.net`
  const bodyWithFallback =
    opts.message?.trim() ||
    (opts.mediaType === 'ptt'
      ? '🎙️ Voice note'
      : opts.mediaFilename
        ? `📎 ${opts.mediaFilename}`
        : '📎 Media attachment')

  const duration =
    typeof opts.durationSec === 'number' && Number.isFinite(opts.durationSec)
      ? Math.round(opts.durationSec)
      : null

  await persistWaMessageRecord({
    unique_id: uniqueId,
    message_id: uniqueId,
    chat_id: chatId,
    org_id: org.id,
    org_phone: 'wa.me',
    sender_phone: 'me@s.whatsapp.net',
    sender_name: opts.leadName ?? null,
    body: bodyWithFallback,
    message_type: opts.mediaUrl ? opts.mediaType || 'document' : 'chat',
    duration,
    timestamp: new Date().toISOString(),
    media_path: opts.mediaUrl ?? null,
    is_deleted: false,
    from_me: true,
    fromMe: true,
    ack: 1,
  })

  return { messageId: uniqueId, chatId, cleanPhone }
}
