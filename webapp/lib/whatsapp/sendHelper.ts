import crypto from 'crypto'
import { prisma } from '@/lib/prisma'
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
      mode: 'baileys_embedded'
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
 * Sends a WhatsApp message 100% natively inside OutreachAI:
 * 1. Built-in embedded Baileys socket (`sessionService`) if a phone is `CONNECTED` in-process, OR
 * 2. Seamless `https://wa.me/<digits>?text=...` Quick-Send fallback on stateless serverless (Vercel).
 * Zero external mf-engine / third-party gateway API calls.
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
      select: { waPhone: true },
    }),
    ensureUserWaOrg(opts.userId),
  ])

  const configuredPhone = user?.waPhone?.trim() || null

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
