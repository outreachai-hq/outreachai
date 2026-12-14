import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { encrypt, safeDecrypt } from '@/lib/encryption'
import { generateText } from '@/lib/ai'
import { assertSafeOutboundUrl, UnsafeOutboundUrlError } from './urlSafety'

export { assertSafeOutboundUrl, UnsafeOutboundUrlError }

export interface EnrichedWaMessage {
  unique_id: string
  message_id: string
  chat_id: string
  org_phone: string
  sender_phone: string
  sender_name: string | null
  body: string | null
  message_type: string
  duration: number | null
  timestamp: string
  media_path: string | null
  is_deleted: boolean
  is_starred: boolean
  has_reaction: boolean
  quoted_message_id: string | null
  from_me: boolean
  fromMe: boolean
  ack: number
  delivery_info: {
    delivered: Record<string, string>
    read: Record<string, string>
  }
}

const FAQ_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'do', 'does',
  'for', 'from', 'get', 'got', 'has', 'have', 'he', 'hello', 'hey', 'hi', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'no', 'not', 'of', 'on',
  'or', 'our', 'please', 'should', 'so', 'some', 'tell', 'that', 'the', 'their',
  'them', 'there', 'these', 'they', 'this', 'to', 'up', 'us', 'was', 'we', 'what',
  'when', 'where', 'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
  'wa', 'qa',
])

function stemFaqToken(word: string): string {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3)
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2)
  if (word.length > 4 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1)
  return word
}

function tokenizeFaqText(text: string): string[] {
  const withoutBracketTags = text.replace(/\[[^\]]*\]/g, ' ').toLowerCase()
  const raw = withoutBracketTags.match(/[a-z0-9]{2,}/g) || []
  const filtered = raw.filter((t) => !FAQ_STOPWORDS.has(t))
  const source = filtered.length > 0 ? filtered : raw
  return Array.from(new Set(source.map(stemFaqToken)))
}

function formatScheduledWaMeUrl(
  chatId: string,
  message: string,
  media?: { mediaUrl?: string | null; mediaType?: string | null; mediaFilename?: string | null },
): string {
  const digits = chatId.replace(/@.+$/, '').replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return ''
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
  return `https://wa.me/${digits}?text=${encodeURIComponent(fullText)}`
}

/**
 * Ensures an OutreachAI `User` has a dedicated built-in `wa_org` row and an encrypted
 * `waApiKey` persisted on `User` so WhatsApp works with zero manual key setup.
 */
export async function ensureUserWaOrg(userId: string) {
  const existing = await prisma.wa_org.findUnique({ where: { userId } })
  if (existing) {
    return existing
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, waApiKey: true },
  })
  if (!user) {
    throw new Error('User not found')
  }

  const existingDecryptedKey = user.waApiKey ? safeDecrypt(user.waApiKey) : null
  if (existingDecryptedKey) {
    const byKey = await prisma.wa_org.findUnique({ where: { apiKey: existingDecryptedKey } })
    if (byKey) {
      if (!byKey.userId) {
        try {
          return await prisma.wa_org.update({ where: { id: byKey.id }, data: { userId } })
        } catch {
          const racedByUser = await prisma.wa_org.findUnique({ where: { userId: user.id } })
          if (racedByUser) return racedByUser
        }
      }
      return byKey
    }
  }

  const apiKey = `wa_${crypto.randomBytes(24).toString('hex')}`
  const signingKey = `whsec_${crypto.randomBytes(24).toString('hex')}`
  const createData = {
    userId: user.id,
    name: user.name || user.email,
    apiKey,
    webhookSigningKey: signingKey,
    active: true,
  }

  let org: Awaited<ReturnType<typeof prisma.wa_org.create>> | null = null
  try {
    if (typeof prisma.wa_org.upsert === 'function') {
      org = await prisma.wa_org.upsert({
        where: { userId: user.id },
        update: {},
        create: createData,
      })
    } else {
      org = await prisma.wa_org.create({ data: createData })
    }
  } catch {
    // Concurrent first-load requests can trigger P2002 on userId — fall back to the winning row.
    org = await prisma.wa_org.findUnique({ where: { userId: user.id } })
  }

  if (!org) {
    throw new Error('Failed to initialize WhatsApp organization')
  }

  if (!user.waApiKey && org.apiKey) {
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { waApiKey: encrypt(org.apiKey) },
      })
    } catch {
      // Non-fatal if ENCRYPTION_KEY is absent in unit tests
    }
  }

  return org
}

/**
 * Resolves the active `wa_org` from:
 * 1. `Authorization: Bearer <waApiKey>` OR `x-api-key: <waApiKey>` (or `?token=` for SSE), OR
 * 2. The authenticated NextAuth `auth()` user session ONLY when no explicit API key header/token was supplied.
 *
 * CRITICAL: If `Authorization` or `x-api-key` header is explicitly present and does NOT match an
 * active `wa_org`, returns `null` immediately without falling back to `auth()` / sandbox!
 */
export async function resolveWaOrgFromRequest(
  req: NextRequest,
  opts?: { allowQueryToken?: boolean },
): Promise<{ org: Awaited<ReturnType<typeof ensureUserWaOrg>>; userId: string | null } | null> {
  const rawAuthHeader = req.headers.get('authorization')
  const rawApiKeyHeader = req.headers.get('x-api-key')

  if (rawAuthHeader !== null || rawApiKeyHeader !== null) {
    let candidateKey = ''
    if (rawAuthHeader !== null && rawAuthHeader.trim() !== '') {
      const trimmedAuth = rawAuthHeader.trim()
      if (!/^Bearer\s+/i.test(trimmedAuth)) {
        return null
      }
      candidateKey = trimmedAuth.replace(/^Bearer\s+/i, '').trim()
    } else if (rawApiKeyHeader !== null) {
      candidateKey = rawApiKeyHeader.trim()
    }

    if (!candidateKey) return null
    const org = await prisma.wa_org.findUnique({ where: { apiKey: candidateKey } })
    if (!org || !org.active) return null
    if (org.apiKey && org.apiKey !== candidateKey) return null
    return { org, userId: org.userId ?? null }
  }

  if (opts?.allowQueryToken && req.nextUrl.searchParams.has('token')) {
    const queryToken = req.nextUrl.searchParams.get('token')?.trim() || ''
    if (!queryToken) return null
    const org = await prisma.wa_org.findUnique({ where: { apiKey: queryToken } })
    if (!org || !org.active) return null
    if (org.apiKey && org.apiKey !== queryToken) return null
    return { org, userId: org.userId ?? null }
  }

  const { auth } = await import('@/lib/auth')
  const session = await auth()
  if (!session?.user?.id) return null
  const org = await ensureUserWaOrg(session.user.id)
  if (!org.active) return null
  return { org, userId: session.user.id }
}

export class WhatsappService {
  // ── Orgs ───────────────────────────────────────────────────────────────────
  async getOrgByApiKey(apiKey: string) {
    return prisma.wa_org.findUnique({ where: { apiKey } })
  }

  async createOrg(name: string, userId?: string | null) {
    const apiKey = `wa_${crypto.randomBytes(24).toString('hex')}`
    const webhookSigningKey = `whsec_${crypto.randomBytes(24).toString('hex')}`
    return prisma.wa_org.create({
      data: { name, apiKey, webhookSigningKey, userId: userId ?? null },
    })
  }

  async listOrgs() {
    const rows = await prisma.wa_org.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        name: true,
        railsWebhookUrl: true,
        active: true,
        phoneLimit: true,
        createdAt: true,
        updatedAt: true,
      },
    })
    return rows.map((row) => {
      const rec = row as unknown as Record<string, unknown>
      const {
        apiKey: _apiKey,
        webhookSigningKey: _webhookSigningKey,
        railsWebhookSecret: _railsWebhookSecret,
        ...redacted
      } = rec
      void _apiKey
      void _webhookSigningKey
      void _railsWebhookSecret
      return redacted
    })
  }

  async getSigningKey(orgId: string) {
    const org = await prisma.wa_org.findUnique({
      where: { id: orgId },
      select: { webhookSigningKey: true },
    })
    if (org?.webhookSigningKey) return org.webhookSigningKey
    const fresh = `whsec_${crypto.randomBytes(24).toString('hex')}`
    await prisma.wa_org.update({
      where: { id: orgId },
      data: { webhookSigningKey: fresh },
    })
    return fresh
  }

  async regenerateSigningKey(orgId: string) {
    const fresh = `whsec_${crypto.randomBytes(24).toString('hex')}`
    await prisma.wa_org.update({
      where: { id: orgId },
      data: { webhookSigningKey: fresh },
    })
    return fresh
  }

  // ── Messages ───────────────────────────────────────────────────────────────
  enrichMessage(m: {
    uniqueId?: string
    unique_id?: string
    messageId?: string
    message_id?: string
    chatId?: string
    chat_id?: string
    orgPhone?: string
    org_phone?: string
    senderPhone?: string
    sender_phone?: string
    senderName?: string | null
    sender_name?: string | null
    body?: string | null
    messageType?: string
    message_type?: string
    duration?: number | null
    timestamp?: Date | string
    mediaPath?: string | null
    media_path?: string | null
    isDeleted?: boolean
    is_deleted?: boolean
    isStarred?: boolean
    is_starred?: boolean
    hasReaction?: boolean
    has_reaction?: boolean
    quotedMessageId?: string | null
    quoted_message_id?: string | null
    fromMe?: boolean
    from_me?: boolean
    ack?: number
    deliveries?: Array<{
      recipientPhone: string
      deliveredAt: Date | null
      readAt: Date | null
    }>
  }): EnrichedWaMessage {
    const delivered: Record<string, string> = {}
    const read: Record<string, string> = {}
    for (const d of m.deliveries || []) {
      if (d.deliveredAt) delivered[d.recipientPhone] = d.deliveredAt.toISOString()
      if (d.readAt) read[d.recipientPhone] = d.readAt.toISOString()
    }
    const uniqueId = m.uniqueId ?? m.unique_id ?? ''
    const fromMe = Boolean(m.fromMe ?? m.from_me)
    const ts =
      m.timestamp instanceof Date
        ? m.timestamp.toISOString()
        : typeof m.timestamp === 'string'
          ? m.timestamp
          : new Date().toISOString()

    return {
      unique_id: uniqueId,
      message_id: m.messageId ?? m.message_id ?? uniqueId,
      chat_id: m.chatId ?? m.chat_id ?? '',
      org_phone: m.orgPhone ?? m.org_phone ?? '',
      sender_phone: m.senderPhone ?? m.sender_phone ?? '',
      sender_name: m.senderName ?? m.sender_name ?? null,
      body: m.body ?? null,
      message_type: m.messageType ?? m.message_type ?? 'chat',
      duration: m.duration ?? null,
      timestamp: ts,
      media_path: m.mediaPath ?? m.media_path ?? null,
      is_deleted: Boolean(m.isDeleted ?? m.is_deleted),
      is_starred: Boolean(m.isStarred ?? m.is_starred),
      has_reaction: Boolean(m.hasReaction ?? m.has_reaction),
      quoted_message_id: m.quotedMessageId ?? m.quoted_message_id ?? null,
      from_me: fromMe,
      fromMe,
      ack: m.ack ?? 0,
      delivery_info: { delivered, read },
    }
  }

  async getMessages(
    orgId: string,
    orgPhone?: string | null,
    chatId?: string,
    limit = 200,
    opts?: { includeDeleted?: boolean },
  ) {
    const rows = await prisma.wa_message.findMany({
      where: {
        orgId,
        ...(opts?.includeDeleted ? {} : { isDeleted: false }),
        ...(orgPhone ? { orgPhone } : {}),
        ...(chatId ? { chatId } : {}),
      },
      orderBy: { timestamp: 'desc' },
      take: Math.min(Math.max(1, limit), 1000),
      include: { deliveries: true, reactions: true, flags: true },
    })
    return rows
      .filter((r) => opts?.includeDeleted || !r.isDeleted)
      .map((r) => this.enrichMessage(r))
  }

  async flagMessage(
    orgId: string,
    messageIdOrUniqueId: string,
    flagType: string,
    notes?: string | null,
    flaggedBy?: string | null,
  ) {
    const msg = await prisma.wa_message.findFirst({
      where: {
        orgId,
        OR: [
          { id: messageIdOrUniqueId },
          { uniqueId: messageIdOrUniqueId },
          { messageId: messageIdOrUniqueId },
        ],
      },
    })
    if (!msg || (msg.orgId && msg.orgId !== orgId)) {
      throw new Error('Message not found')
    }
    const flag = await prisma.wa_message_flag.create({
      data: {
        messageId: msg.id,
        flagType,
        notes: notes ?? null,
        flaggedBy: flaggedBy ?? null,
      },
    })
    await prisma.wa_chat
      .update({
        where: {
          orgId_chatId: {
            orgId,
            chatId: msg.chatId,
          },
        },
        data: { flagCount: { increment: 1 } },
      })
      .catch(() => {})
    return flag
  }

  // ── Contacts ───────────────────────────────────────────────────────────────
  async listContacts(
    orgId: string,
    offset = 0,
    limit = 500,
    search?: string,
    orgPhone?: string | null,
  ) {
    const where = {
      orgId,
      ...(orgPhone ? { orgPhone } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { phone: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    }
    const [contacts, total] = await Promise.all([
      prisma.wa_contact.findMany({
        where,
        skip: Math.max(0, offset),
        take: Math.min(Math.max(1, limit), 2000),
        orderBy: { updatedAt: 'desc' },
      }),
      prisma.wa_contact.count({ where }),
    ])
    return { contacts, total, from: offset, to: offset + contacts.length }
  }

  async upsertContact(
    contactIdOrPhone: string,
    name: string | null,
    phone: string | null,
    orgId: string,
    orgPhone?: string | null,
  ) {
    const digits = (phone || contactIdOrPhone).replace(/\D/g, '')
    const jid = contactIdOrPhone.includes('@')
      ? contactIdOrPhone
      : `${digits || contactIdOrPhone}@s.whatsapp.net`

    return prisma.wa_contact.upsert({
      where: {
        orgId_jid: {
          orgId,
          jid,
        },
      },
      create: {
        jid,
        name,
        phone: digits || phone,
        orgId,
        orgPhone: orgPhone ?? null,
      },
      update: {
        ...(name ? { name } : {}),
        ...(digits ? { phone: digits } : {}),
        ...(orgPhone ? { orgPhone } : {}),
      },
    })
  }

  async resolveContactName(orgId: string, jid: string): Promise<string | null> {
    const c = await prisma.wa_contact.findUnique({
      where: {
        orgId_jid: {
          orgId,
          jid,
        },
      },
    })
    if (c && c.orgId && c.orgId !== orgId) return null
    return c?.name || c?.pushname || c?.phone || null
  }

  // ── Chats & Persistence ────────────────────────────────────────────────────
  async getRecentChats(
    orgId: string,
    orgPhone?: string | null,
    opts?: { includeArchived?: boolean },
  ) {
    const rawChats = await prisma.wa_chat.findMany({
      where: {
        orgId,
        ...(orgPhone ? { orgPhone } : {}),
        ...(opts?.includeArchived ? {} : { isArchived: false }),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    })

    const chats = rawChats.filter((c) => opts?.includeArchived || !c.isArchived)
    if (chats.length === 0) return []

    const chatIds = chats.map((c) => c.chatId)
    const [labels, latestMsgs] = await Promise.all([
      prisma.wa_chat_label.findMany({
        where: { orgId, chatId: { in: chatIds } },
        include: { label: true },
      }),
      prisma.wa_message.findMany({
        where: { orgId, chatId: { in: chatIds }, isDeleted: false },
        orderBy: { timestamp: 'desc' },
        distinct: ['chatId'],
      }),
    ])

    const labelsByChat = new Map<string, Array<{ id: string; name: string; color: string }>>()
    for (const cl of labels) {
      if (cl.label.orgId && cl.label.orgId !== orgId) continue
      const arr = labelsByChat.get(cl.chatId) ?? []
      arr.push({ id: cl.label.id, name: cl.label.name, color: cl.label.color })
      labelsByChat.set(cl.chatId, arr)
    }
    const lastMsgByChat = new Map(
      latestMsgs.filter((m) => !m.isDeleted).map((m) => [m.chatId, m]),
    )

    return chats.map((c) => {
      const lm = lastMsgByChat.get(c.chatId)
      return {
        id: c.id,
        chat_id: c.chatId,
        org_phone: c.orgPhone,
        chat_name: c.chatName || c.chatId.replace(/@.+$/, ''),
        chat_type: c.chatType,
        status: c.status,
        is_archived: c.isArchived,
        is_muted: c.isMuted,
        assigned_to: c.assignedTo,
        unread_count: c.messageUnreadCount,
        flag_count: c.flagCount,
        labels: labelsByChat.get(c.chatId) ?? [],
        last_message: lm ? lm.body : null,
        last_message_at: lm ? lm.timestamp.toISOString() : c.updatedAt.toISOString(),
        updated_at: c.updatedAt.toISOString(),
      }
    })
  }

  async getChatStatus(chatId: string, orgId: string) {
    const c =
      (await prisma.wa_chat
        .findUnique({
          where: {
            orgId_chatId: { orgId, chatId },
          },
        })
        .catch(() => null)) ??
      (await prisma.wa_chat
        .findFirst({ where: { orgId, chatId } })
        .catch(() => null))
    if (!c || (c.orgId && c.orgId !== orgId)) return null
    return {
      chat_id: c.chatId,
      org_id: c.orgId,
      status: c.status,
      assigned_to: c.assignedTo,
    }
  }

  async setChatStatus(
    chatId: string,
    orgId: string,
    status: string,
    assignedTo?: string | null,
    orgPhone = 'default',
  ) {
    return prisma.wa_chat.upsert({
      where: {
        orgId_chatId: {
          orgId,
          chatId,
        },
      },
      create: {
        chatId,
        orgId,
        orgPhone,
        status,
        assignedTo: assignedTo ?? null,
      },
      update: {
        status,
        ...(assignedTo !== undefined ? { assignedTo } : {}),
        ...(status === 'closed' ? { closedAt: new Date() } : {}),
      },
    })
  }

  async archiveChat(chatId: string, orgId: string, isArchived = true, orgPhone = 'default') {
    return prisma.wa_chat.upsert({
      where: {
        orgId_chatId: {
          orgId,
          chatId,
        },
      },
      create: {
        chatId,
        orgId,
        orgPhone,
        isArchived,
      },
      update: {
        isArchived,
      },
    })
  }

  async deleteChat(chatIdOrId: string, orgId: string) {
    const existing = await prisma.wa_chat
      .findFirst({
        where: {
          orgId,
          OR: [{ id: chatIdOrId }, { chatId: chatIdOrId }],
        },
      })
      .catch(() => null)

    const resolvedChatId = existing?.chatId || chatIdOrId
    await Promise.all([
      prisma.wa_chat_label
        .deleteMany({ where: { orgId, chatId: resolvedChatId } })
        .catch(() => {}),
      prisma.wa_message
        .updateMany({
          where: { orgId, chatId: resolvedChatId },
          data: { isDeleted: true },
        })
        .catch(() => {}),
      prisma.wa_chat.deleteMany({
        where: {
          orgId,
          OR: [{ id: chatIdOrId }, { chatId: resolvedChatId }],
        },
      }),
    ])
  }

  // ── Labels ─────────────────────────────────────────────────────────────────
  async listLabels(orgId: string) {
    const rows = await prisma.wa_label.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
    })
    const seen = new Set<string>()
    return rows.filter((row) => {
      const key = row.name.trim().toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  async createLabel(orgId: string, name: string, color = '#25D366') {
    const cleanName = name.trim()
    const existingRows = await prisma.wa_label.findMany({ where: { orgId } })
    const existing = existingRows.find(
      (l) => l.name.trim().toLowerCase() === cleanName.toLowerCase(),
    )
    if (existing) {
      return existing
    }
    return prisma.wa_label.create({ data: { orgId, name: cleanName, color } })
  }

  async deleteLabel(id: string, orgId: string) {
    await prisma.wa_label.deleteMany({ where: { id, orgId } })
  }

  async getChatLabels(chatId: string, orgId: string) {
    const rows = await prisma.wa_chat_label.findMany({
      where: { chatId, orgId },
      include: { label: true },
    })
    return rows
      .filter((r) => !r.label.orgId || r.label.orgId === orgId)
      .map((r) => r.label)
  }

  async addChatLabel(chatId: string, labelId: string, orgId: string) {
    const labelCheck = await prisma.wa_label
      .findMany({ where: { id: labelId }, take: 1 })
      .catch(() => [])
    if (labelCheck[0]?.orgId && labelCheck[0].orgId !== orgId) {
      throw new Error('Label not found')
    }
    return prisma.wa_chat_label.upsert({
      where: { chatId_labelId: { chatId, labelId } },
      create: { chatId, labelId, orgId },
      update: { orgId },
    })
  }

  async removeChatLabel(chatId: string, labelId: string, orgId: string) {
    await prisma.wa_chat_label.deleteMany({ where: { chatId, labelId, orgId } })
  }

  async getChatsByLabel(labelId: string, orgId: string) {
    const links = await prisma.wa_chat_label.findMany({ where: { labelId, orgId } })
    const chatIds = links.map((l) => l.chatId)
    if (chatIds.length === 0) return []
    return prisma.wa_chat.findMany({ where: { orgId, chatId: { in: chatIds } } })
  }

  // ── Webhooks & Signed Dispatch ─────────────────────────────────────────────
  async listWebhooks(orgId: string) {
    const rows = await prisma.wa_webhook.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
    })
    const seen = new Set<string>()
    return rows.filter((row) => {
      const key = row.url.trim().toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  async createWebhook(
    orgId: string,
    url: string,
    secret?: string | null,
    events: string[] = [],
    phones: string[] = ['all'],
  ) {
    const safeUrl = assertSafeOutboundUrl(url).toString()
    const existingRows = await prisma.wa_webhook.findMany({ where: { orgId } })
    const existing = existingRows.find(
      (w) => w.url.trim().toLowerCase() === safeUrl.toLowerCase(),
    )
    if (existing) {
      return prisma.wa_webhook.update({
        where: { id: existing.id },
        data: {
          url: safeUrl,
          ...(secret !== undefined ? { secret } : {}),
          events,
          phones,
          active: true,
        },
      })
    }
    return prisma.wa_webhook.create({
      data: { orgId, url: safeUrl, secret: secret ?? null, events, phones, active: true },
    })
  }

  async updateWebhook(
    orgId: string,
    id: number,
    body: {
      url?: string
      secret?: string | null
      events?: string[]
      phones?: string[]
      active?: boolean
      [key: string]: unknown
    },
  ) {
    const rows = await prisma.wa_webhook.findMany({
      where: { id, orgId },
      take: 1,
    })
    const existing = rows[0]
    if (!existing || (existing.orgId && existing.orgId !== orgId)) {
      throw new Error('Webhook not found')
    }

    const patch: {
      url?: string
      secret?: string | null
      events?: string[]
      phones?: string[]
      active?: boolean
    } = {}

    if (body.url !== undefined) {
      patch.url = assertSafeOutboundUrl(String(body.url)).toString()
    }
    if (body.secret !== undefined) {
      patch.secret = body.secret === null ? null : String(body.secret)
    }
    if (Array.isArray(body.events)) {
      patch.events = body.events.map(String)
    }
    if (Array.isArray(body.phones)) {
      patch.phones = body.phones.map(String)
    }
    if (typeof body.active === 'boolean') {
      patch.active = body.active
    }

    return prisma.wa_webhook.update({
      where: { id: existing.id },
      data: patch,
    })
  }

  async deleteWebhook(id: number, orgId: string) {
    await prisma.wa_webhook.deleteMany({ where: { id, orgId } })
  }

  async dispatchWebhooks(orgId: string, orgPhone: string | null, eventType: string, payload: unknown) {
    const [org, webhooks] = await Promise.all([
      prisma.wa_org.findUnique({ where: { id: orgId }, select: { webhookSigningKey: true } }),
      prisma.wa_webhook.findMany({ where: { orgId, active: true } }),
    ])
    if (webhooks.length === 0) return

    const { dispatchWaWebhookJob } = await import('@/lib/queues/whatsapp.queue')

    for (const wh of webhooks) {
      const events = Array.isArray(wh.events) ? (wh.events as string[]) : []
      const phones = Array.isArray(wh.phones) ? (wh.phones as string[]) : ['all']
      const eventMatches = events.length === 0 || events.includes(eventType)
      const phoneMatches = phones.includes('all') || (orgPhone ? phones.includes(orgPhone) : true)
      if (!eventMatches || !phoneMatches) continue

      await dispatchWaWebhookJob({
        webhookId: wh.id,
        url: wh.url,
        secret: wh.secret,
        signingKey: org?.webhookSigningKey ?? null,
        eventType,
        payload: (payload && typeof payload === 'object' ? payload : { value: payload }) as Record<
          string,
          unknown
        >,
        orgId,
      })
    }
  }

  // ── Tickets ────────────────────────────────────────────────────────────────
  async listTickets(orgId: string, status?: string) {
    return prisma.wa_ticket.findMany({
      where: { orgId, ...(status ? { status } : {}) },
      orderBy: { createdAt: 'desc' },
    })
  }

  async createTicket(
    orgId: string,
    data: { subject: string; chatId?: string; priority?: string; description?: string; assignedTo?: string },
  ) {
    return prisma.wa_ticket.create({
      data: {
        orgId,
        subject: data.subject,
        chatId: data.chatId ?? null,
        priority: data.priority || 'medium',
        description: data.description ?? null,
        assignedTo: data.assignedTo ?? null,
      },
    })
  }

  async updateTicket(
    orgId: string,
    id: string,
    body: {
      status?: string
      priority?: string
      assignedTo?: string | null
      subject?: string
      description?: string
      [key: string]: unknown
    },
  ) {
    const existing = await prisma.wa_ticket.findFirst({ where: { id, orgId } })
    if (!existing || (existing.orgId && existing.orgId !== orgId)) {
      throw new Error('Ticket not found')
    }

    const patch: {
      status?: string
      priority?: string
      subject?: string
      description?: string | null
      assignedTo?: string | null
      resolvedAt?: Date | null
    } = {}

    if (typeof body.status === 'string' && body.status.trim()) {
      const nextStatus = body.status.trim()
      patch.status = nextStatus
      patch.resolvedAt =
        nextStatus === 'resolved' || nextStatus === 'closed' ? new Date() : null
    }
    if (typeof body.priority === 'string' && body.priority.trim()) {
      patch.priority = body.priority.trim()
    }
    if (typeof body.subject === 'string' && body.subject.trim()) {
      patch.subject = body.subject.trim()
    }
    if (body.description !== undefined) {
      patch.description = body.description === null ? null : String(body.description)
    }
    if (body.assignedTo !== undefined) {
      patch.assignedTo = body.assignedTo === null ? null : String(body.assignedTo)
    }

    return prisma.wa_ticket.update({
      where: { id: existing.id },
      data: patch,
    })
  }

  async deleteTicket(id: string, orgId: string) {
    await prisma.wa_ticket.deleteMany({ where: { id, orgId } })
  }

  // ── AI Auto-Responder & Knowledge Base ─────────────────────────────────────
  async getAiConfig(orgId: string) {
    return prisma.wa_ai_config.findUnique({ where: { orgId } })
  }

  async upsertAiConfig(
    orgId: string,
    data: {
      enabled?: boolean
      nickname?: string
      instructions?: string
      archetype?: string
      activation?: string
      delaySeconds?: number
      anthropicKey?: string | null
      model?: string
    },
  ) {
    return prisma.wa_ai_config.upsert({
      where: { orgId },
      create: {
        orgId,
        enabled: data.enabled ?? false,
        nickname: data.nickname ?? 'AI Assistant',
        instructions: data.instructions ?? '',
        archetype: data.archetype ?? 'professional',
        activation: data.activation ?? 'auto',
        delaySeconds: data.delaySeconds ?? 2,
        anthropicKey: data.anthropicKey ?? null,
        model: data.model ?? 'claude-sonnet-4-6',
      },
      update: data,
    })
  }

  async listKnowledgeBase(orgId: string) {
    const rows = await prisma.wa_knowledge_base.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
    })
    const seen = new Set<string>()
    return rows.filter((row) => {
      const key = row.question.trim().toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  async createFaq(orgId: string, question: string, answer: string) {
    const cleanQuestion = question.trim()
    const cleanAnswer = answer.trim()
    const existingRows = await prisma.wa_knowledge_base.findMany({ where: { orgId } })
    const existing = existingRows.find(
      (f) => f.question.trim().toLowerCase() === cleanQuestion.toLowerCase(),
    )
    if (existing) {
      if (existing.answer !== cleanAnswer && typeof prisma.wa_knowledge_base.update === 'function') {
        return prisma.wa_knowledge_base.update({
          where: { contextId: existing.contextId },
          data: { answer: cleanAnswer, status: 'active' },
        })
      }
      return existing
    }
    return prisma.wa_knowledge_base.create({
      data: { orgId, type: 'faq', question: cleanQuestion, answer: cleanAnswer, status: 'active' },
    })
  }

  async updateFaq(
    orgId: string,
    contextId: string,
    data: { question?: string; answer?: string; status?: string },
  ) {
    const rows = await prisma.wa_knowledge_base.findMany({
      where: { contextId, orgId },
      take: 1,
    })
    const existing = rows[0]
    if (!existing || (existing.orgId && existing.orgId !== orgId)) {
      throw new Error('Knowledge base entry not found')
    }

    const patch: { question?: string; answer?: string; status?: string } = {}
    if (typeof data.question === 'string' && data.question.trim()) {
      patch.question = data.question.trim()
    }
    if (typeof data.answer === 'string' && data.answer.trim()) {
      patch.answer = data.answer.trim()
    }
    if (typeof data.status === 'string' && data.status.trim()) {
      patch.status = data.status.trim()
    }

    if (typeof prisma.wa_knowledge_base.update === 'function') {
      return prisma.wa_knowledge_base.update({
        where: { contextId: existing.contextId },
        data: patch,
      })
    }
    return { ...existing, ...patch, updatedAt: new Date() }
  }

  async deleteFaq(contextId: string, orgId: string) {
    await prisma.wa_knowledge_base.deleteMany({ where: { contextId, orgId } })
  }

  async generateAiAutoReply(orgId: string, inboundMessage: string): Promise<string> {
    const [org, cfg, faqs] = await Promise.all([
      prisma.wa_org
        .findUnique({ where: { id: orgId }, select: { userId: true } })
        .catch(() => null),
      this.getAiConfig(orgId),
      this.listKnowledgeBase(orgId),
    ])

    const activeFaqs = faqs.filter((f) => !f.status || f.status === 'active')
    const kbContext = activeFaqs
      .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
      .join('\n\n')

    const systemPrompt = [
      `You are ${cfg?.nickname || 'an AI Sales & Support Assistant'} (${cfg?.archetype || 'professional'} tone) replying on WhatsApp.`,
      'Keep replies concise, natural, and under 80 words for WhatsApp mobile readability.',
      cfg?.instructions ? `Custom instructions: ${cfg.instructions}` : '',
      kbContext ? `Knowledge Base FAQs:\n${kbContext}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')

    try {
      const reply = await generateText(
        `Prospect WhatsApp message: "${inboundMessage}"\n\nWrite a helpful WhatsApp reply:`,
        {
          systemPrompt,
          maxTokens: 250,
          userId: org?.userId ?? undefined,
        },
      )
      if (reply?.trim()) return reply.trim()
    } catch {
      // Fallback to tokenized stopword-filtered FAQ keyword matcher when no LLM API key is configured
    }

    const inboundTokens = tokenizeFaqText(inboundMessage)
    let bestFaq: (typeof activeFaqs)[number] | null = null
    let bestScore = 0

    if (inboundTokens.length > 0) {
      for (const faq of activeFaqs) {
        const qTokens = new Set(tokenizeFaqText(faq.question))
        const aTokens = new Set(tokenizeFaqText(faq.answer))
        let score = 0
        let matchedInQuestion = 0

        for (const tok of inboundTokens) {
          if (qTokens.has(tok)) {
            score += 3
            matchedInQuestion++
          } else if (aTokens.has(tok)) {
            score += 1
          }
        }

        if (matchedInQuestion > 0 && qTokens.size > 0) {
          score += (matchedInQuestion / qTokens.size) * 2
        }

        if (score > bestScore) {
          bestScore = score
          bestFaq = faq
        }
      }
    }

    if (bestFaq && bestScore >= 1) {
      return bestFaq.answer
    }

    return `Hi! Thanks for reaching out on WhatsApp — ${cfg?.nickname || 'our team'} received your message and will follow up shortly.`
  }

  // ── Scheduled Messages ─────────────────────────────────────────────────────
  async listScheduled(orgId: string) {
    const rows = await prisma.wa_scheduled_message.findMany({
      where: { orgId },
      orderBy: { scheduledAt: 'asc' },
    })
    return rows.map((r) => {
      const wa_me_url = formatScheduledWaMeUrl(r.chatId, r.message, {
        mediaUrl: r.mediaUrl,
        mediaType: r.mediaType,
        mediaFilename: r.mediaFilename,
      })
      return {
        ...r,
        wa_me_url,
        waMeUrl: wa_me_url,
      }
    })
  }

  async createScheduled(
    orgId: string,
    data: {
      chatId: string
      orgPhone: string
      bookingId?: string | null
      message: string
      scheduledAt: Date
      mediaUrl?: string | null
      mediaType?: string | null
      mediaFilename?: string | null
    },
  ) {
    const jid = data.chatId.includes('@')
      ? data.chatId
      : `${data.chatId.replace(/\D/g, '')}@s.whatsapp.net`
    const created = await prisma.wa_scheduled_message.create({
      data: {
        orgId,
        chatId: jid,
        orgPhone: data.orgPhone,
        ...(data.bookingId !== undefined ? { bookingId: data.bookingId } : {}),
        message: data.message,
        mediaUrl: data.mediaUrl || null,
        mediaType: data.mediaType || null,
        mediaFilename: data.mediaFilename || null,
        scheduledAt: data.scheduledAt,
        status: 'pending',
      },
    })

    const { dispatchWaScheduledJob } = await import('@/lib/queues/whatsapp.queue')
    await dispatchWaScheduledJob(
      {
        id: created.id,
        orgId,
        chatId: created.chatId,
        orgPhone: created.orgPhone,
        message: created.message,
      },
      created.scheduledAt,
    ).catch(() => {})

    return created
  }

  async deleteScheduled(id: string, orgId: string) {
    await prisma.wa_scheduled_message.deleteMany({ where: { id, orgId } })
    const { removeWaScheduledJob } = await import('@/lib/queues/whatsapp.queue')
    await removeWaScheduledJob(id).catch(() => {})
  }

  // ── Search, Analytics & Stats ──────────────────────────────────────────────
  async searchMessages(orgId: string, q: string, limit = 50) {
    if (!q.trim()) return []
    const rows = await prisma.wa_message.findMany({
      where: {
        orgId,
        isDeleted: false,
        body: { contains: q.trim(), mode: 'insensitive' },
      },
      orderBy: { timestamp: 'desc' },
      take: Math.min(200, Math.max(1, limit)),
    })
    return rows.filter((r) => !r.isDeleted).map((r) => this.enrichMessage(r))
  }

  async getAnalytics(orgId: string) {
    const [totalMessages, sentMessages, receivedMessages, totalChats, openTickets, connectedPhones, pendingScheduled] =
      await Promise.all([
        prisma.wa_message.count({ where: { orgId, isDeleted: false } }),
        prisma.wa_message.count({ where: { orgId, fromMe: true, isDeleted: false } }),
        prisma.wa_message.count({ where: { orgId, fromMe: false, isDeleted: false } }),
        prisma.wa_chat.count({ where: { orgId } }),
        prisma.wa_ticket.count({ where: { orgId, status: 'open' } }),
        prisma.wa_phone.count({ where: { orgId, isReady: true } }),
        prisma.wa_scheduled_message.count({
          where: { orgId, status: { in: ['pending', 'awaiting_phone'] } },
        }),
      ])

    return {
      total_messages: totalMessages,
      sent_messages: sentMessages,
      received_messages: receivedMessages,
      total_chats: totalChats,
      open_tickets: openTickets,
      connected_phones: connectedPhones,
      pending_scheduled: pendingScheduled,
      reply_rate_pct:
        sentMessages > 0 ? Math.min(100, Math.round((receivedMessages / sentMessages) * 1000) / 10) : 0,
    }
  }

  async getStats(orgId: string) {
    const [phones, chats, messages, contacts, labels, webhooks, tickets, faqs] = await Promise.all([
      prisma.wa_phone.count({ where: { orgId } }),
      prisma.wa_chat.count({ where: { orgId } }),
      prisma.wa_message.count({ where: { orgId, isDeleted: false } }),
      prisma.wa_contact.count({ where: { orgId } }),
      prisma.wa_label.count({ where: { orgId } }),
      prisma.wa_webhook.count({ where: { orgId } }),
      prisma.wa_ticket.count({ where: { orgId } }),
      prisma.wa_knowledge_base.count({ where: { orgId } }),
    ])
    return { phones, chats, messages, contacts, labels, webhooks, tickets, faqs }
  }
}

export const whatsappService = new WhatsappService()
export default whatsappService
