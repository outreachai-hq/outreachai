import crypto from 'crypto'
import { EventEmitter } from 'events'
import makeWASocket, {
  Browsers,
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getContentType,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  type WASocket,
  type WAMessage,
  type WAMessageKey,
} from '@whiskeysockets/baileys'
import pino from 'pino'
import QRCode from 'qrcode'
import { prisma } from '@/lib/prisma'
import { Activity } from '@/lib/activity'
import { runWorkflowsForEvent } from '@/lib/workflowEngine'
import {
  MAX_MEDIA_VAULT_BYTES,
  resolveVaultBufferFromUrl,
  storeMediaAsset,
  transcribeInboundVoiceNote,
} from './mediaVault'
import {
  clearPostgresAuthState,
  hasPairedPostgresCreds,
  loadPostgresAuthState,
} from './postgresAuthState'
import { callingCodeOf } from './phone'
import { assertSafeOutboundUrl, UnsafeOutboundUrlError } from './urlSafety'
import { whatsappService } from './whatsappService'
import {
  acquirePhoneSocketLease,
  dispatchWorkerCommand,
  getActiveWorkerStatus,
  isDedicatedWorkerProcess,
  releasePhoneSocketLease,
} from './workerBus'

export interface WaMessageRecord {
  unique_id: string
  message_id: string
  chat_id: string
  org_id: string | null
  org_phone: string | null
  sender_phone: string
  sender_name: string | null
  body: string
  message_type: string
  duration: number | null
  timestamp: string
  media_path: string | null
  is_deleted: boolean
  from_me: boolean
  fromMe: boolean
  ack: number
  quoted_id?: string | null
}

export interface WaNotificationRecord {
  type: string
  chat_id: string
  org_phone: string | null
  unique_id: string
  author: string
  body: string | null
  timestamp: string
  metadata: Record<string, unknown> | null
}

export interface WaSession {
  phoneId: string
  orgId: string | null
  orgPhone: string | null
  displayName?: string | null
  state: 'connecting' | 'waiting_for_qr' | 'connected' | 'disconnected'
  pairingStage?: 'idle' | 'qr_ready' | 'completing_handshake' | 'connected'
  qrCode: string | null
  qrDataUrl: string | null
  pairingCode?: string | null
  sock: WASocket | null
  flushAuthSaves?: () => Promise<void>
  deleted?: boolean
  messages: WaMessageRecord[]
  notifications: WaNotificationRecord[]
  messageMap: Map<string, WaSessionMessageRecord>
}

type WaSessionMessageRecord = WaMessageRecord

interface GlobalWaState {
  sessions: Map<string, WaSession>
  reconnectAttempts: Map<string, number>
  startingSet: Set<string>
  events: EventEmitter
  bootstrapped: boolean
  cachedVersion: [number, number, number] | null
  versionFetchedAt: number
}

const g = globalThis as unknown as { __outreachWaRuntime?: GlobalWaState }
if (!g.__outreachWaRuntime) {
  const ev = new EventEmitter()
  ev.setMaxListeners(100)
  g.__outreachWaRuntime = {
    sessions: new Map(),
    reconnectAttempts: new Map(),
    startingSet: new Set(),
    events: ev,
    bootstrapped: false,
    cachedVersion: null,
    versionFetchedAt: 0,
  }
}

const rt = g.__outreachWaRuntime
export const smEvents = rt.events
export const sessions = rt.sessions

const MSG_BUFFER_MAX = 1500
const MAX_RECONNECT_ATTEMPTS = 10
const VERSION_TTL_MS = 60 * 60 * 1000
const SKIP_TYPES = new Set(['protocolMessage', 'senderKeyDistributionMessage'])
const INBOUND_STOP_RE = /^(stop|unsubscribe|opt\s*out|remove\s*me|do\s*not\s*message)\b/i

const TYPE_MAP: Record<string, string> = {
  conversation: 'chat',
  extendedTextMessage: 'chat',
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  pttMessage: 'ptt',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  contactMessage: 'contact',
  locationMessage: 'location',
}

function pushToBuffer<T>(buf: T[], item: T) {
  buf.push(item)
  if (buf.length > MSG_BUFFER_MAX) {
    buf.splice(0, buf.length - MSG_BUFFER_MAX)
  }
}

function extractBarePhone(jid: string | null | undefined): string | null {
  if (!jid) return null
  return jid.split(':')[0].split('@')[0].replace(/\D/g, '') || null
}

/**
 * The chat a message belongs to, as a phone JID whenever WhatsApp lets us learn the number.
 * Newer clients address 1:1 chats by a private `@lid` ID; keeping that ID would show a fake
 * "phone number" in the inbox, split the conversation from the one our outbound message
 * started, and break lead matching.
 */
async function canonicalChatJid(sock: WASocket, key: WAMessageKey): Promise<string> {
  const remote = key.remoteJid || ''
  if (!isLidUser(remote)) return remote
  if (key.remoteJidAlt && isPnUser(key.remoteJidAlt)) return jidNormalizedUser(key.remoteJidAlt)
  try {
    const pn = await sock.signalRepository?.lidMapping?.getPNForLID(remote)
    if (pn && isPnUser(pn)) return jidNormalizedUser(pn)
  } catch {
    // mapping unavailable — keep the private ID, which is still a valid reply target
  }
  return remote
}

const NOT_ON_WA_CACHE_MS = 6 * 60 * 60 * 1000
const registeredJidCache = new Map<string, { jid: string | null; at: number }>()

/**
 * Confirms a phone JID has a WhatsApp account before sending, and returns WhatsApp's own JID
 * for it. Baileys otherwise "sends" to unregistered numbers without error and the message is
 * never delivered. A 10-digit number from an older send gets the connected phone's country
 * code as a second candidate. Private-ID and group JIDs are returned unchanged; if the lookup
 * itself fails the original JID is used rather than blocking the send.
 */
export async function resolveRegisteredJid(
  s: Pick<WaSession, 'sock' | 'orgPhone'>,
  jid: string,
): Promise<string> {
  if (!isPnUser(jid) || !s.sock) return jid
  const digits = extractBarePhone(jid)
  if (!digits) return jid

  const candidates = [digits]
  const ownCode = callingCodeOf(s.orgPhone)
  if (ownCode && digits.length === 10) candidates.push(ownCode + digits)
  if (ownCode && digits.length === 11 && digits.startsWith('0')) candidates.push(ownCode + digits.slice(1))

  for (const candidate of candidates) {
    const cached = registeredJidCache.get(candidate)
    if (cached && Date.now() - cached.at < NOT_ON_WA_CACHE_MS) {
      if (cached.jid) return cached.jid
      continue
    }
    let results: Array<{ jid: string; exists: unknown }> | undefined
    try {
      results = await s.sock.onWhatsApp(candidate)
    } catch {
      return jid
    }
    if (!results) return jid
    const hit = results.find((r) => Boolean(r.exists))
    const resolved = hit?.jid ? jidNormalizedUser(hit.jid) : null
    registeredJidCache.set(candidate, { jid: resolved, at: Date.now() })
    if (resolved) return resolved
  }
  throw new Error(
    `Invalid WhatsApp number: +${digits} is not registered on WhatsApp. Check the number and its country code.`,
  )
}

function extractBody(msg: WAMessage): string {
  if (!msg.message) return ''
  const key = getContentType(msg.message)
  const m = msg.message as Record<string, unknown>
  if (key === 'conversation') return String(m.conversation ?? '')
  if (key === 'extendedTextMessage') {
    return String((m.extendedTextMessage as { text?: string })?.text ?? '')
  }
  if (key === 'imageMessage') {
    return String((m.imageMessage as { caption?: string })?.caption ?? '')
  }
  if (key === 'videoMessage') {
    return String((m.videoMessage as { caption?: string })?.caption ?? '')
  }
  if (key === 'documentMessage') {
    return String((m.documentMessage as { caption?: string; fileName?: string })?.caption ?? '')
  }
  return ''
}

function msgType(msg: WAMessage): string {
  if (!msg.message) return 'unknown'
  const key = getContentType(msg.message)
  return (key && TYPE_MAP[key]) || key || 'unknown'
}

function buildMessageRecord(msg: WAMessage, orgPhone: string | null): WaMessageRecord {
  const uniqueId = msg.key.id || crypto.randomUUID()
  const chatId = msg.key.remoteJid || ''
  const fromMe = Boolean(msg.key.fromMe)
  const senderJid = fromMe
    ? orgPhone
      ? `${orgPhone}@s.whatsapp.net`
      : chatId
    : msg.key.participant || chatId
  const tsNum = Number(msg.messageTimestamp || Math.floor(Date.now() / 1000))
  const isoTs = new Date(tsNum > 1e12 ? tsNum : tsNum * 1000).toISOString()

  return {
    unique_id: uniqueId,
    message_id: uniqueId,
    chat_id: chatId,
    org_id: null,
    org_phone: orgPhone,
    sender_phone: senderJid,
    sender_name: msg.pushName || null,
    body: extractBody(msg),
    message_type: msgType(msg),
    duration: null,
    timestamp: isoTs,
    media_path: null,
    is_deleted: false,
    from_me: fromMe,
    fromMe,
    ack: fromMe ? 1 : 2,
  }
}

export async function mirrorWaMessageToUnifiedInbox(opts: {
  orgId: string | null
  chatId: string
  body: string
  fromMe: boolean
  senderName?: string | null
  externalId?: string
}) {
  if (!opts.orgId || isJidGroup(opts.chatId) || !opts.body.trim()) return

  const org = await prisma.wa_org
    .findUnique({ where: { id: opts.orgId }, select: { userId: true } })
    .catch(() => null)
  const userId = org?.userId
  if (!userId) return

  const peerDigits = extractBarePhone(opts.chatId)
  if (!peerDigits) return
  // A private `@lid` ID is not a phone number: never match it against lead phones,
  // opt-out lists or Booked runs.
  const isPrivateId = Boolean(isLidUser(opts.chatId))

  const now = new Date()
  const matchedLead = isPrivateId
    ? null
    : await Promise.resolve(
        prisma.lead.findFirst({
          where: {
            leadList: { userId },
            phone: { contains: peerDigits.slice(-10) },
          },
          select: { id: true, firstName: true, lastName: true, email: true },
        }),
      ).catch(() => null)

  const displayName =
    opts.senderName ||
    (matchedLead ? [matchedLead.firstName, matchedLead.lastName].filter(Boolean).join(' ') : '') ||
    (isPrivateId ? 'WhatsApp contact' : `+${peerDigits}`)

  let conv = await Promise.resolve(
    prisma.conversation.findFirst({
      where: { userId, channel: 'whatsapp', smsPhone: peerDigits },
      select: { id: true },
    }),
  ).catch(() => null)

  if (conv) {
    await Promise.resolve(
      prisma.conversation.update({
        where: { id: conv.id },
        data: {
          lastMessageAt: now,
          lastSenderIsMe: opts.fromMe,
          unread: !opts.fromMe,
          ...(matchedLead?.id ? { leadId: matchedLead.id } : {}),
          ...(matchedLead?.email ? { participantEmail: matchedLead.email } : {}),
        },
      }),
    ).catch(() => {})
  } else {
    conv = await Promise.resolve(
      prisma.conversation.create({
        data: {
          userId,
          leadId: matchedLead?.id ?? null,
          channel: 'whatsapp',
          smsPhone: peerDigits,
          participantName: displayName,
          participantEmail: matchedLead?.email ?? null,
          lastMessageAt: now,
          lastSenderIsMe: opts.fromMe,
          unread: !opts.fromMe,
        },
        select: { id: true },
      }),
    ).catch(() => null)
  }

  if (conv) {
    await Promise.resolve(
      prisma.message.create({
        data: {
          conversationId: conv.id,
          direction: opts.fromMe ? 'out' : 'in',
          body: opts.body,
          externalId: opts.externalId ?? null,
          sentAt: now,
        },
      }),
    ).catch(() => {})

    if (!opts.fromMe) {
      if (!isPrivateId && INBOUND_STOP_RE.test(opts.body.trim())) {
        import('./sendHelper')
          .then(({ recordWhatsAppOptOut }) =>
            recordWhatsAppOptOut({
              userId,
              phone: peerDigits,
              reason: 'STOP',
              source: 'inbound_stop',
              orgId: opts.orgId,
            }),
          )
          .catch(() => {})
      }

      if (matchedLead) {
        Activity.whatsappReplied({
          userId,
          leadId: matchedLead.id,
          phone: peerDigits,
        }).catch(() => {})
      }
      runWorkflowsForEvent('conversation.reply_received', userId, {
        conversationId: conv.id,
        channel: 'whatsapp',
        leadId: matchedLead?.id ?? null,
      }).catch(() => {})

      // Run autonomous Booked reply classification, $2.00 metering, meeting CONFIRM/RESCHEDULE & STOP opt-out
      if (!isPrivateId && !opts.externalId?.startsWith('sim_in_') && opts.body?.trim()) {
        import('@/lib/booked/whatsappReplyHandler')
          .then(({ handleInboundWhatsAppMessage }) =>
            handleInboundWhatsAppMessage({
              userId,
              fromPhone: peerDigits,
              body: opts.body,
              orgId: opts.orgId,
            }),
          )
          .catch(() => {})
      }
    }
  }
}

export async function persistWaMessageRecord(record: WaMessageRecord) {
  const orgId = record.org_id || 'default'
  const orgPhone = record.org_phone || 'default'
  const isGroup = isJidGroup(record.chat_id)
  // In a group the sender's name is the poster, not the chat: never name the group after them.
  const chatName = isGroup
    ? 'WhatsApp group'
    : record.sender_name || (isLidUser(record.chat_id) ? 'WhatsApp contact' : record.chat_id.replace(/@.+$/, ''))

  await prisma.wa_chat
    .upsert({
      where: {
        orgId_chatId: {
          orgId,
          chatId: record.chat_id,
        },
      },
      create: {
        orgId,
        chatId: record.chat_id,
        orgPhone,
        chatType: isGroup ? 'group' : 'user',
        chatName,
        messageUnreadCount: record.from_me ? 0 : 1,
      },
      update: {
        orgPhone,
        ...(record.sender_name && !record.from_me && !isGroup ? { chatName: record.sender_name } : {}),
        messageUnreadCount: record.from_me ? 0 : { increment: 1 },
      },
    })
    .catch(() => {})

  await prisma.wa_message
    .upsert({
      where: { uniqueId: record.unique_id },
      create: {
        orgId: record.org_id,
        chatId: record.chat_id,
        uniqueId: record.unique_id,
        messageId: record.message_id || record.unique_id,
        senderPhone: record.sender_phone,
        senderName: record.sender_name,
        orgPhone,
        fromMe: record.from_me,
        body: record.body,
        messageType: record.message_type,
        duration: record.duration,
        mediaPath: record.media_path,
        ack: record.ack,
        isDeleted: record.is_deleted,
        quotedMessageId: record.quoted_id ?? null,
        timestamp: new Date(record.timestamp),
      },
      update: {
        ack: record.ack,
        isDeleted: record.is_deleted,
        body: record.body || undefined,
        ...(record.duration !== null && record.duration !== undefined
          ? { duration: record.duration }
          : {}),
      },
    })
    .catch(() => {})

  await mirrorWaMessageToUnifiedInbox({
    orgId: record.org_id,
    chatId: record.chat_id,
    body: record.body,
    fromMe: record.from_me,
    senderName: record.sender_name,
    externalId: record.unique_id,
  }).catch(() => {})
}

export async function renderQrDataUrl(qr: string): Promise<string | null> {
  return QRCode.toDataURL(qr, {
    width: 320,
    margin: 2,
    errorCorrectionLevel: 'L',
    color: { dark: '#0f172a', light: '#ffffff' },
  }).catch(() => null)
}

async function getBaileysVersion(): Promise<[number, number, number]> {
  if (rt.cachedVersion && Date.now() - rt.versionFetchedAt < VERSION_TTL_MS) {
    return rt.cachedVersion
  }
  try {
    const { version } = await Promise.race([
      fetchLatestBaileysVersion(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('version_fetch_timeout')), 3_000),
      ),
    ])
    rt.cachedVersion = version
    rt.versionFetchedAt = Date.now()
    return version
  } catch {
    return (DEFAULT_CONNECTION_CONFIG.version as [number, number, number]) || [2, 3000, 1057620564]
  }
}

function phoneData(s: WaSession) {
  return {
    phone_id: s.phoneId,
    org_id: s.orgId,
    wa_state:
      s.state === 'connected'
        ? 'CONNECTED'
        : s.state === 'waiting_for_qr'
          ? 'WAITING_FOR_QR'
          : s.state === 'connecting'
            ? 'CONNECTING'
            : 'DISCONNECTED',
    is_ready: s.state === 'connected',
    org_phone: s.orgPhone,
    display_name: s.displayName ?? null,
    qr_code: s.qrCode,
    qr_code_data_url: s.qrDataUrl,
    pairing_code: s.pairingCode ?? null,
    pairing_stage: s.pairingStage ?? 'idle',
    is_browser_open: s.state !== 'disconnected',
  }
}

/**
 * Closes and evicts an in-memory Baileys `WASocket` when this worker node loses its
 * single-leader PostgreSQL socket lease (`acquirePhoneSocketLease` returns `false`),
 * preventing split-brain `440 connectionReplaced` stream fights.
 */
export function evictDisplacedSession(phoneId: string): void {
  const s = rt.sessions.get(phoneId)
  if (!s) return
  s.deleted = true
  s.state = 'disconnected'
  rt.sessions.delete(phoneId)
  rt.reconnectAttempts.delete(phoneId)
  try {
    s.sock?.end?.(undefined)
  } catch {
    // Ignore socket close error
  }
  s.sock = null
}

export async function startSession(
  phoneId: string,
  orgId?: string | null,
  knownOrgPhone?: string | null,
): Promise<void> {
  if (rt.startingSet.has(phoneId)) return

  // Prevent Baileys 440 connectionReplaced stream fights: if a 24/7 dedicated worker is
  // actively heartbeating, web/serverless instances never open competing WebSockets.
  if (!isDedicatedWorkerProcess()) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online && orgId) {
      await prisma.wa_phone
        .upsert({
          where: { phoneId },
          create: {
            phoneId,
            orgId,
            orgPhone: knownOrgPhone ?? null,
            waState: 'CONNECTING',
            isReady: false,
            isBrowserOpen: true,
          },
          update: { isBrowserOpen: true },
        })
        .catch(() => {})
      await dispatchWorkerCommand({
        orgId,
        phoneId,
        action: 'start_session',
        payload: { knownOrgPhone: knownOrgPhone ?? null },
        timeoutMs: 4_000,
      }).catch(() => {})
      return
    }
  }

  rt.startingSet.add(phoneId)

  try {
    const prior = rt.sessions.get(phoneId)
    const effectiveOrgId = orgId ?? prior?.orgId ?? null
    const effectiveOrgPhone = knownOrgPhone ?? prior?.orgPhone ?? null

    // Never upsert here: only explicit `createPhone()` inserts into `wa_phones`.
    // Using `updateMany` ensures a deleted phone slot can never be resurrected by another Lambda.
    if (effectiveOrgId) {
      await prisma.wa_phone
        .updateMany({
          where: { phoneId, orgId: effectiveOrgId },
          data: {
            waState: 'CONNECTING',
            isBrowserOpen: true,
          },
        })
        .catch(() => {})
    }

    if (isDedicatedWorkerProcess()) {
      const workerOwner = process.env.WA_WORKER_ID || `worker_${process.pid}`
      const leased = await acquirePhoneSocketLease(phoneId, workerOwner)
      if (!leased) return
    }

    let session = rt.sessions.get(phoneId)
    if (!session) {
      session = {
        phoneId,
        orgId: effectiveOrgId,
        orgPhone: effectiveOrgPhone,
        state: 'connecting',
        qrCode: null,
        qrDataUrl: null,
        sock: null,
        messages: [],
        notifications: [],
        messageMap: new Map(),
      }
      rt.sessions.set(phoneId, session)
    } else {
      session.state = 'connecting'
      session.deleted = false
      if (effectiveOrgId) session.orgId = effectiveOrgId
    }

    const [{ state, saveCreds, flushPendingSaves, clearState }, version] = await Promise.all([
      loadPostgresAuthState(phoneId),
      getBaileysVersion(),
    ])

    if (session.sock) {
      try {
        session.sock.end(undefined)
      } catch {}
    }

    const sock = makeWASocket({
      version,
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }) as never,
      browser: Browsers.macOS('Chrome'),
      qrTimeout: 25_000,
      connectTimeoutMs: 20_000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
    })

    session.sock = sock
    session.flushAuthSaves = flushPendingSaves

    sock.ev.on('creds.update', () => {
      void saveCreds().catch(() => {})
    })

    sock.ev.on('connection.update', async (update) => {
      if (session!.deleted || !rt.sessions.has(phoneId)) {
        try {
          sock.end(undefined)
        } catch {}
        return
      }

      if (session!.sock && session!.sock !== sock) {
        return
      }

      // Cross-Lambda deletion check: if another serverless instance deleted this phone from PG,
      // stop this socket immediately so rotating QR codes never resurrect a deleted session.
      if (session!.orgId) {
        const existsInDb = await prisma.wa_phone
          .findUnique({ where: { phoneId }, select: { phoneId: true } })
          .catch(() => ({ phoneId }))
        if (!existsInDb) {
          session!.deleted = true
          rt.sessions.delete(phoneId)
          rt.reconnectAttempts.delete(phoneId)
          try {
            sock.end(undefined)
          } catch {}
          return
        }
      }

      const { connection, lastDisconnect, qr, isNewLogin } = update

      if (isNewLogin) {
        session!.pairingStage = 'completing_handshake'
        session!.state = 'connecting'
        session!.qrCode = null
        session!.qrDataUrl = null
        await flushPendingSaves().catch(() => {})
        if (session!.orgId) {
          await prisma.wa_phone
            .update({
              where: { phoneId },
              data: { waState: 'CONNECTING', qrCode: null },
            })
            .catch(() => {})
        }
        smEvents.emit('org.phone.status', {
          orgId: session!.orgId,
          phone_id: phoneId,
          stage: 'completing_handshake',
          message: 'QR scanned! Finalizing encrypted WhatsApp handshake…',
        })
      }

      if (qr) {
        session!.qrCode = qr
        session!.state = 'waiting_for_qr'
        session!.pairingStage = 'qr_ready'
        session!.qrDataUrl = await renderQrDataUrl(qr)
        if (session!.orgId) {
          await prisma.wa_phone
            .updateMany({
              where: { phoneId, orgId: session!.orgId },
              data: {
                waState: 'WAITING_FOR_QR',
                isReady: false,
                qrCode: qr,
              },
            })
            .catch(() => {})
        }
        smEvents.emit('org.phone.qr', {
          orgId: session!.orgId,
          phone_id: phoneId,
          qr_code: qr,
          qr_code_data_url: session!.qrDataUrl,
        })
      }

      if (connection === 'open') {
        rt.reconnectAttempts.set(phoneId, 0)
        const connectedPhone = extractBarePhone(sock.user?.id) || session!.orgPhone
        session!.orgPhone = connectedPhone
        session!.displayName = sock.user?.name ?? session!.displayName ?? null
        session!.state = 'connected'
        session!.pairingStage = 'connected'
        session!.qrCode = null
        session!.qrDataUrl = null
        session!.pairingCode = null

        await flushPendingSaves().catch(() => {})
        setTimeout(() => {
          void flushPendingSaves().catch(() => {})
        }, 700)

        if (session!.orgId) {
          await prisma.wa_phone
            .updateMany({
              where: { phoneId, orgId: session!.orgId },
              data: {
                orgPhone: connectedPhone,
                waState: 'CONNECTED',
                isReady: true,
                qrCode: null,
                pairingCode: null,
                connectedAt: new Date(),
                ...(sock.user?.name ? { displayName: sock.user.name } : {}),
              },
            })
            .catch(() => {})

          // Sync connected phone onto User.waPhone automatically
          const org = await prisma.wa_org
            .findUnique({ where: { id: session!.orgId }, select: { userId: true } })
            .catch(() => null)
          if (org?.userId && connectedPhone) {
            await prisma.user
              .update({
                where: { id: org.userId },
                data: { waPhone: connectedPhone },
              })
              .catch(() => {})
          }
        }

        smEvents.emit('org.phone.connected', {
          orgId: session!.orgId,
          phone_id: phoneId,
          org_phone: connectedPhone,
          display_name: session!.displayName ?? null,
        })
      }

      if (connection === 'close') {
        await flushPendingSaves().catch(() => {})

        const statusCode = (
          lastDisconnect?.error as { output?: { statusCode?: number } } | undefined
        )?.output?.statusCode
        const loggedOut = statusCode === DisconnectReason.loggedOut || statusCode === 401
        const isRestartRequired =
          !loggedOut &&
          (statusCode === DisconnectReason.restartRequired ||
            statusCode === 515 ||
            session!.pairingStage === 'completing_handshake')

        if (isRestartRequired) {
          rt.reconnectAttempts.set(phoneId, 0)
          session!.state = 'connecting'
          session!.qrCode = null
          session!.qrDataUrl = null
          smEvents.emit('org.phone.status', {
            orgId: session!.orgId,
            phone_id: phoneId,
            stage: 'completing_handshake',
            message: 'Completing WhatsApp device registration…',
          })
          setTimeout(() => {
            if (rt.sessions.has(phoneId) && !session!.deleted) {
              void startSession(phoneId, session!.orgId, session!.orgPhone)
            }
          }, 150)
          return
        }

        session!.state = 'disconnected'
        session!.pairingStage = 'idle'
        session!.qrCode = null
        session!.qrDataUrl = null

        if (session!.orgId) {
          await prisma.wa_phone
            .update({
              where: { phoneId },
              data: {
                waState: 'DISCONNECTED',
                isReady: false,
                qrCode: null,
                disconnectedAt: new Date(),
              },
            })
            .catch(() => {})
        }

        smEvents.emit('org.phone.disconnected', {
          orgId: session!.orgId,
          phone_id: phoneId,
          org_phone: session!.orgPhone,
          status_code: statusCode ?? null,
        })

        if (loggedOut) {
          await clearState()
          rt.reconnectAttempts.delete(phoneId)
        } else {
          const attempts = (rt.reconnectAttempts.get(phoneId) ?? 0) + 1
          rt.reconnectAttempts.set(phoneId, attempts)
          if (attempts <= MAX_RECONNECT_ATTEMPTS && rt.sessions.has(phoneId)) {
            const delay = Math.min(1_500 * Math.pow(2, attempts - 1), 60_000)
            setTimeout(() => {
              if (rt.sessions.has(phoneId) && !session!.deleted) {
                void startSession(phoneId, session!.orgId, session!.orgPhone)
              }
            }, delay)
          }
        }
      }
    })

    sock.ev.on('messages.upsert', async ({ messages: upserted }) => {
      for (const msg of upserted) {
        if (!msg.message) continue
        // Status updates and channels are not conversations and cannot be replied to.
        const rawRemote = msg.key.remoteJid || ''
        if (isJidBroadcast(rawRemote) || isJidNewsletter(rawRemote)) continue
        const mtype = getContentType(msg.message)
        if (mtype && SKIP_TYPES.has(mtype)) continue

        if (mtype === 'reactionMessage') {
          const react = (msg.message as {
            reactionMessage?: { key?: { id?: string }; text?: string }
          }).reactionMessage
          const targetUniqueId = react?.key?.id
          const emoji = react?.text || ''
          if (targetUniqueId && emoji) {
            const targetRow = await prisma.wa_message
              .findFirst({
                where: {
                  uniqueId: targetUniqueId,
                  ...(session!.orgId ? { orgId: session!.orgId } : {}),
                },
                select: { id: true },
              })
              .catch(() => null)
            if (targetRow) {
              const reactor = extractBarePhone(msg.key.participant || msg.key.remoteJid) || 'peer'
              await prisma.wa_message_reaction
                .upsert({
                  where: {
                    messageId_reactedByPhone_emoji: {
                      messageId: targetRow.id,
                      reactedByPhone: reactor,
                      emoji,
                    },
                  },
                  create: {
                    messageId: targetRow.id,
                    reactedByPhone: reactor,
                    emoji,
                  },
                  update: { reactedAt: new Date() },
                })
                .catch(() => {})
            }
          }
          continue
        }

        const isNew = !session!.messageMap.has(msg.key.id || '')
        const record = buildMessageRecord(msg, session!.orgPhone)
        record.org_id = session!.orgId
        record.chat_id = await canonicalChatJid(sock, msg.key)

        // Download inbound prospect media (PDFs, images, PTT voice notes <= 4 MB) into Media Vault
        // and auto-transcribe inbound voice notes (checking BYOK keys + env keys)
        if (
          isNew &&
          !record.from_me &&
          session!.orgId &&
          mtype &&
          ['imageMessage', 'documentMessage', 'audioMessage', 'videoMessage'].includes(mtype)
        ) {
          try {
            const rawMedia = (msg.message as Record<string, unknown>)[mtype] as
              | {
                  mimetype?: string
                  fileName?: string
                  seconds?: number
                  ptt?: boolean
                  fileLength?: number | { low?: number }
                }
              | undefined
            const rawLen =
              typeof rawMedia?.fileLength === 'number'
                ? rawMedia.fileLength
                : Number(rawMedia?.fileLength?.low || 0)

            if (!rawLen || rawLen <= MAX_MEDIA_VAULT_BYTES) {
              const dlBuf = await downloadMediaMessage(msg, 'buffer', {})
              if (Buffer.isBuffer(dlBuf) && dlBuf.byteLength > 0 && dlBuf.byteLength <= MAX_MEDIA_VAULT_BYTES) {
                const isVoice = mtype === 'audioMessage'
                const isPtt = isVoice && Boolean(rawMedia?.ptt)
                const mime =
                  rawMedia?.mimetype ||
                  (isVoice
                    ? 'audio/ogg'
                    : mtype === 'imageMessage'
                      ? 'image/jpeg'
                      : 'application/octet-stream')
                const transcript = isVoice
                  ? await transcribeInboundVoiceNote(dlBuf, mime, { orgId: session!.orgId })
                  : null
                const stored = await storeMediaAsset({
                  orgId: session!.orgId,
                  direction: 'inbound',
                  mediaType: isPtt ? 'ptt' : record.message_type,
                  fileName: rawMedia?.fileName || null,
                  mimeType: mime,
                  buffer: dlBuf,
                  durationSec: typeof rawMedia?.seconds === 'number' ? rawMedia.seconds : null,
                  transcript,
                })
                record.media_path = stored.publicUrl
                if (isPtt) record.message_type = 'ptt'
                if (typeof rawMedia?.seconds === 'number') {
                  record.duration = rawMedia.seconds
                }
                if (isVoice) {
                  record.body = transcript
                    ? transcript
                    : record.body || '[Voice note received]'
                } else if (!record.body && rawMedia?.fileName) {
                  record.body = `[Attachment: ${rawMedia.fileName}]`
                }
              }
            }
          } catch {
            // Non-fatal if WhatsApp CDN media download fails
          }
        }

        pushToBuffer(session!.messages, record)
        session!.messageMap.set(record.unique_id, record)
        await persistWaMessageRecord(record)

        if (record.sender_name && record.chat_id && session!.orgId) {
          await whatsappService
            .upsertContact(
              record.chat_id,
              record.sender_name,
              extractBarePhone(record.chat_id),
              session!.orgId,
              session!.orgPhone,
            )
            .catch(() => {})
        }

        smEvents.emit(isNew ? 'message.created' : 'message.updated', {
          orgId: session!.orgId,
          ...record,
        })

        if (session!.orgId) {
          const whEvent = isNew
            ? record.from_me
              ? 'message.sent'
              : 'message.received'
            : 'message.updated'
          void whatsappService
            .dispatchWebhooks(session!.orgId, session!.orgPhone, whEvent, record)
            .catch(() => {})

          // Optional AI Auto-Responder on inbound 1:1 messages (never reply to STOP opt-outs)
          if (
            isNew &&
            !record.from_me &&
            !isJidGroup(record.chat_id) &&
            record.body.trim() &&
            !INBOUND_STOP_RE.test(record.body.trim())
          ) {
            const aiCfg = await whatsappService.getAiConfig(session!.orgId).catch(() => null)
            if (aiCfg?.enabled && session!.orgPhone) {
              const orgPhone = session!.orgPhone
              const orgIdSnap = session!.orgId
              setTimeout(
                async () => {
                  try {
                    const reply = await whatsappService.generateAiAutoReply(orgIdSnap, record.body)
                    await sendMessage(orgPhone, record.chat_id, reply, orgIdSnap)
                  } catch {
                    // Ignore auto-reply failure if socket disconnected
                  }
                },
                Math.max(500, (aiCfg.delaySeconds ?? 2) * 1000),
              )
            }
          }
        }
      }
    })

    sock.ev.on('messages.update', async (updates) => {
      for (const u of updates) {
        const msgId = u.key?.id
        if (!msgId) continue
        const existing = session!.messageMap.get(msgId)

        if (typeof u.update?.status === 'number') {
          const ack = u.update.status
          const prevAck = existing?.ack ?? 0
          if (existing) existing.ack = ack
          await prisma.wa_message
            .updateMany({
              where: {
                uniqueId: msgId,
                ...(session!.orgId ? { orgId: session!.orgId } : {}),
              },
              data: { ack },
            })
            .catch(() => {})

          if (ack >= 3 && prevAck < 3 && session!.orgId) {
            const remoteJid = u.key?.remoteJid || existing?.chat_id || ''
            const peerDigits = extractBarePhone(remoteJid) || remoteJid.replace(/@.+$/, '')
            prisma.wa_org
              .findUnique({ where: { id: session!.orgId }, select: { userId: true } })
              .then((org) => {
                if (!org?.userId) return
                return runWorkflowsForEvent('whatsapp.message_read', org.userId, {
                  messageId: msgId,
                  chatId: remoteJid,
                  phone: peerDigits,
                })
              })
              .catch(() => {})
          }
        }
        if (u.update?.message === null) {
          if (existing) existing.is_deleted = true
          await prisma.wa_message
            .updateMany({
              where: {
                uniqueId: msgId,
                ...(session!.orgId ? { orgId: session!.orgId } : {}),
              },
              data: { isDeleted: true },
            })
            .catch(() => {})
        }
      }
    })

    sock.ev.on('contacts.upsert', (contacts) => {
      if (!session!.orgId) return
      for (const c of contacts) {
        const name = c.notify || c.name || null
        const digits = extractBarePhone(c.id)
        if (name || digits) {
          void whatsappService
            .upsertContact(c.id, name, digits, session!.orgId, session!.orgPhone)
            .catch(() => {})
        }
      }
    })
  } finally {
    rt.startingSet.delete(phoneId)
  }
}

export async function bootstrap(): Promise<void> {
  if (rt.bootstrapped) return
  if (!isDedicatedWorkerProcess()) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) return
  }
  rt.bootstrapped = true
  const dbPhones = await prisma.wa_phone.findMany().catch(() => [])
  for (const p of dbPhones) {
    void startSession(p.phoneId, p.orgId, p.orgPhone).catch(() => {})
  }
}

function resolveSession(
  phoneOrId: string,
  orgId?: string | null,
  allowDefaultFallback = false,
): WaSession | null {
  const byId = rt.sessions.get(phoneOrId) ?? null
  if (byId) {
    if (orgId && byId.orgId !== orgId) return null
    return byId
  }
  return getSessionByPhone(phoneOrId, orgId, allowDefaultFallback)
}

export function getSessionByPhone(
  orgPhone: string,
  orgId?: string | null,
  allowDefaultFallback = true,
): WaSession | null {
  const cleanTarget = orgPhone.replace(/\D/g, '')
  for (const s of rt.sessions.values()) {
    if (orgId && s.orgId !== orgId) continue
    if (s.orgPhone === orgPhone || (cleanTarget && s.orgPhone === cleanTarget)) {
      return s
    }
  }
  if (orgId && allowDefaultFallback && (orgPhone === 'default' || cleanTarget.length > 0)) {
    for (const s of rt.sessions.values()) {
      if (s.orgId === orgId && s.state === 'connected') return s
    }
  }
  return null
}

export async function createPhone(orgId: string) {
  const phoneId = crypto.randomUUID()

  if (!isDedicatedWorkerProcess()) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      await prisma.wa_phone
        .create({
          data: {
            phoneId,
            orgId,
            waState: 'CONNECTING',
            isReady: false,
            isBrowserOpen: true,
          },
        })
        .catch(() => {})
      await dispatchWorkerCommand({
        orgId,
        phoneId,
        action: 'start_session',
        payload: {},
        timeoutMs: 6_000,
      }).catch(() => {})

      const row = await prisma.wa_phone.findUnique({ where: { phoneId } }).catch(() => null)
      const qrDataUrl = row?.qrCode ? await renderQrDataUrl(row.qrCode) : null
      return {
        phone_id: phoneId,
        org_id: orgId,
        wa_state: row?.isReady ? 'CONNECTED' : row?.qrCode ? 'WAITING_FOR_QR' : 'CONNECTING',
        is_ready: Boolean(row?.isReady),
        org_phone: row?.orgPhone ?? null,
        display_name: row?.displayName ?? null,
        qr_code: row?.qrCode ?? null,
        qr_code_data_url: qrDataUrl,
        pairing_code: row?.pairingCode ?? null,
        pairing_stage: row?.isReady ? 'connected' : row?.qrCode ? 'qr_ready' : 'idle',
        is_browser_open: true,
      }
    }
  }

  await prisma.wa_phone
    .upsert({
      where: { phoneId },
      create: {
        phoneId,
        orgId,
        waState: 'CONNECTING',
        isReady: false,
        isBrowserOpen: true,
      },
      update: {
        waState: 'CONNECTING',
        isBrowserOpen: true,
      },
    })
    .catch(() => {})

  await startSession(phoneId, orgId)
  for (let i = 0; i < 18; i++) {
    const cur = rt.sessions.get(phoneId)
    if (cur?.qrCode || cur?.state === 'connected') break
    await new Promise((r) => setTimeout(r, 250))
  }
  const mem = rt.sessions.get(phoneId)
  if (mem) return phoneData(mem)
  return {
    phone_id: phoneId,
    org_id: orgId,
    wa_state: 'DISCONNECTED',
    is_ready: false,
    org_phone: null,
    display_name: null,
    qr_code: null,
    qr_code_data_url: null,
    pairing_code: null,
    pairing_stage: 'idle',
    is_browser_open: true,
  }
}

export async function getAllPhonesMerged(orgId: string) {
  const [dbRows, workerStatus] = await Promise.all([
    prisma.wa_phone
      .findMany({ where: { orgId }, orderBy: { createdAt: 'desc' } })
      .catch(() => null),
    isDedicatedWorkerProcess()
      ? Promise.resolve({ online: false })
      : getActiveWorkerStatus(),
  ])

  if (dbRows !== null) {
    const validIds = new Set(dbRows.map((r) => r.phoneId))
    for (const [id, s] of rt.sessions.entries()) {
      if (s.orgId === orgId && (!validIds.has(id) || workerStatus.online)) {
        s.deleted = true
        try {
          s.sock?.end?.(undefined)
        } catch {}
        rt.sessions.delete(id)
        rt.reconnectAttempts.delete(id)
      }
    }
  }

  const memByPhoneId = new Map<string, ReturnType<typeof phoneData>>()
  if (!workerStatus.online) {
    for (const s of rt.sessions.values()) {
      if (s.orgId === orgId && !s.deleted) {
        memByPhoneId.set(s.phoneId, phoneData(s))
      }
    }
  }

  for (const row of dbRows ?? []) {
    const existingMem = memByPhoneId.get(row.phoneId)
    if (existingMem && row.isReady && !existingMem.is_ready) {
      memByPhoneId.set(row.phoneId, {
        phone_id: row.phoneId,
        org_id: row.orgId,
        wa_state: 'CONNECTED',
        is_ready: true,
        org_phone: row.orgPhone,
        display_name: row.displayName ?? null,
        qr_code: null,
        qr_code_data_url: null,
        pairing_code: null,
        pairing_stage: 'connected',
        is_browser_open: row.isBrowserOpen,
      })
      continue
    }

    if (!existingMem) {
      const qrDataUrl = row.qrCode ? await renderQrDataUrl(row.qrCode) : null
      memByPhoneId.set(row.phoneId, {
        phone_id: row.phoneId,
        org_id: row.orgId,
        wa_state: row.isReady ? 'CONNECTED' : row.waState || 'DISCONNECTED',
        is_ready: row.isReady,
        org_phone: row.orgPhone,
        display_name: row.displayName ?? null,
        qr_code: row.qrCode,
        qr_code_data_url: qrDataUrl,
        pairing_code: row.pairingCode ?? null,
        pairing_stage: row.isReady ? 'connected' : row.qrCode ? 'qr_ready' : 'idle',
        is_browser_open: row.isBrowserOpen,
      })
    }
  }

  return Array.from(memByPhoneId.values())
}

export function getAllPhones(orgId?: string | null) {
  const all = Array.from(rt.sessions.values())
  return (orgId ? all.filter((s) => s.orgId === orgId) : all).map(phoneData)
}

export function getPhone(phoneOrId: string, orgId?: string | null) {
  const s = resolveSession(phoneOrId, orgId, false)
  return s ? phoneData(s) : null
}

export function getQrCode(phoneOrId: string, orgId?: string | null): string | null {
  const s = resolveSession(phoneOrId, orgId, false)
  return s?.qrCode || null
}

export async function getQrCodeAsync(
  phoneOrId: string,
  orgId?: string | null,
): Promise<string | null> {
  const mem = getQrCode(phoneOrId, orgId)
  if (mem) return mem
  const row = await prisma.wa_phone
    .findFirst({
      where: {
        ...(orgId ? { orgId } : {}),
        OR: [{ phoneId: phoneOrId }, { orgPhone: phoneOrId }],
      },
      select: { phoneId: true, orgId: true, orgPhone: true, isReady: true, qrCode: true },
    })
    .catch(() => null)
  if (row && orgId && row.orgId && row.orgId !== orgId) return null
  if (row?.isReady) return null

  if (!isDedicatedWorkerProcess() && row) {
    const workerStatus = await getActiveWorkerStatus()
    if (!workerStatus.online) {
      const curMem = rt.sessions.get(row.phoneId)
      if (!curMem || curMem.state === 'disconnected' || !curMem.sock) {
        await startSession(row.phoneId, row.orgId, row.orgPhone ?? null)
      }
      for (let i = 0; i < 20; i++) {
        const cur = rt.sessions.get(row.phoneId)
        if (cur?.qrCode) return cur.qrCode
        if (cur?.state === 'connected') return null
        await new Promise((r) => setTimeout(r, 250))
      }
    }
  }

  return row?.qrCode || null
}

export async function requestPairingCode(
  phoneOrId: string,
  phoneNumber: string,
  orgId?: string | null,
): Promise<string> {
  const digits = phoneNumber.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Invalid phone number: enter 7–15 digits including country code')
  }

  if (!isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      const delegated = await dispatchWorkerCommand<{ code?: string }>({
        orgId,
        phoneId: phoneOrId,
        action: 'request_pairing_code',
        payload: { phoneNumber: digits },
        timeoutMs: 9_000,
      })
      if (delegated.executed && delegated.result?.code) {
        return delegated.result.code
      }
      throw new Error(
        delegated.executed
          ? 'Worker did not return a pairing code'
          : delegated.reason,
      )
    }
  }

  let session = resolveSession(phoneOrId, orgId, false)
  if ((!session || !session.sock || session.state === 'disconnected') && orgId) {
    const existingRow = await prisma.wa_phone
      .findFirst({
        where: {
          orgId,
          OR: [{ phoneId: phoneOrId }, { orgPhone: phoneOrId }],
        },
      })
      .catch(() => null)
    if (!existingRow) {
      throw new Error('Phone session not found')
    }
    await startSession(existingRow.phoneId, orgId, existingRow.orgPhone ?? null)
    session = resolveSession(existingRow.phoneId, orgId, false)
  }

  const targetId = session?.phoneId ?? phoneOrId
  for (let i = 0; i < 26; i++) {
    session = resolveSession(targetId, orgId, false)
    if (session?.state === 'connected') {
      throw new Error('Phone is already connected')
    }
    if (session?.sock && (session.qrCode || session.state === 'waiting_for_qr')) {
      break
    }
    await new Promise((r) => setTimeout(r, 250))
  }

  if (!session) throw new Error('Phone session not found')
  if (!session.sock) throw new Error('Phone is still initializing — try again in 2 seconds')
  if (session.state === 'connected') throw new Error('Phone is already connected')

  const code = await session.sock.requestPairingCode(digits)
  session.pairingCode = code
  await session.flushAuthSaves?.().catch(() => {})
  await prisma.wa_phone
    .update({
      where: { phoneId: session.phoneId },
      data: { pairingCode: code },
    })
    .catch(() => {})
  return code
}

export async function deletePhone(phoneOrId: string, orgId?: string | null): Promise<boolean> {
  const s = resolveSession(phoneOrId, orgId, false)
  const candidateId = s?.phoneId ?? phoneOrId

  let owned = await prisma.wa_phone
    .findFirst({
      where: {
        phoneId: candidateId,
        ...(orgId ? { orgId } : {}),
      },
    })
    .catch(() => null)

  if (!owned && orgId && /^\+?\d+$/.test(phoneOrId)) {
    owned = await prisma.wa_phone
      .findFirst({
        where: {
          orgPhone: phoneOrId.replace(/\D/g, ''),
          orgId,
        },
      })
      .catch(() => null)
  }

  if (owned && orgId && owned.orgId && owned.orgId !== orgId) {
    owned = null
  }

  // Strictly verify orgId ownership BEFORE clearing Signal auth state or dispatching worker commands!
  if (!owned && (!s || (orgId && s.orgId !== orgId))) {
    return false
  }

  const targetId = owned?.phoneId ?? s!.phoneId
  if (s) {
    s.deleted = true
    rt.sessions.delete(s.phoneId)
    rt.reconnectAttempts.delete(s.phoneId)
    try {
      s.sock?.end?.(undefined)
    } catch {
      // Ignore socket close error
    }
  }
  if (isDedicatedWorkerProcess()) {
    await releasePhoneSocketLease(targetId, process.env.WA_WORKER_ID || `worker_${process.pid}`)
  } else if (orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      await dispatchWorkerCommand({
        orgId,
        phoneId: targetId,
        action: 'delete_session',
        payload: {},
        timeoutMs: 4_000,
      }).catch(() => {})
    }
  }
  await clearPostgresAuthState(targetId)
  const deleted = await prisma.wa_phone
    .deleteMany({
      where: {
        OR: [{ phoneId: targetId }, { orgPhone: targetId }],
        ...(orgId ? { orgId } : {}),
      },
    })
    .catch(() => ({ count: 0 }))
  return Boolean(s || owned || deleted.count > 0)
}

export async function resetPhone(phoneOrId: string, orgId?: string | null): Promise<boolean> {
  const s = resolveSession(phoneOrId, orgId, false)
  const candidateId = s?.phoneId ?? phoneOrId

  let owned = await prisma.wa_phone
    .findFirst({
      where: {
        phoneId: candidateId,
        ...(orgId ? { orgId } : {}),
      },
    })
    .catch(() => null)

  if (!owned && orgId && /^\+?\d+$/.test(phoneOrId)) {
    owned = await prisma.wa_phone
      .findFirst({
        where: {
          orgPhone: phoneOrId.replace(/\D/g, ''),
          orgId,
        },
      })
      .catch(() => null)
  }

  if (owned && orgId && owned.orgId && owned.orgId !== orgId) {
    owned = null
  }

  // Strictly verify orgId ownership BEFORE clearing Signal auth state or restarting!
  if (!owned && (!s || (orgId && s.orgId !== orgId))) {
    return false
  }

  const targetId = owned?.phoneId ?? s!.phoneId
  const targetOrgId = owned?.orgId ?? s?.orgId ?? orgId ?? null

  if (!isDedicatedWorkerProcess() && targetOrgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      await dispatchWorkerCommand({
        orgId: targetOrgId,
        phoneId: targetId,
        action: 'reset_session',
        payload: {},
        timeoutMs: 6_000,
      }).catch(() => {})
      return true
    }
  }
  if (s) {
    try {
      s.sock?.end?.(undefined)
    } catch {
      // Ignore socket close error
    }
  }
  await clearPostgresAuthState(targetId)
  await startSession(targetId, targetOrgId, null)
  return true
}

export async function restartPhone(phoneOrId: string, orgId?: string | null): Promise<boolean> {
  const s = resolveSession(phoneOrId, orgId, false)
  const dbRow = !s
    ? await prisma.wa_phone
        .findFirst({ where: { phoneId: phoneOrId, ...(orgId ? { orgId } : {}) } })
        .catch(() => null)
    : null
  if (dbRow && orgId && dbRow.orgId && dbRow.orgId !== orgId) return false
  if (!s && !dbRow) return false
  const targetId = s?.phoneId ?? dbRow!.phoneId
  const targetOrgId = s?.orgId ?? dbRow?.orgId ?? orgId ?? null

  if (!isDedicatedWorkerProcess() && targetOrgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      await dispatchWorkerCommand({
        orgId: targetOrgId,
        phoneId: targetId,
        action: 'restart_session',
        payload: {},
        timeoutMs: 6_000,
      }).catch(() => {})
      return true
    }
  }

  if (s) {
    try {
      s.sock?.end?.(undefined)
    } catch {
      // Ignore socket close error
    }
  }
  await startSession(targetId, targetOrgId, s?.orgPhone ?? dbRow?.orgPhone ?? null)
  return true
}

/**
 * Rehydrates a PostgreSQL-paired Baileys phone session on demand when a cold Vercel
 * Serverless Lambda handles an outbound message (`workerStatus.online === false`).
 */
export async function ensureConnectedSession(
  phoneOrId: string,
  orgId?: string | null,
  timeoutMs = 12_000,
): Promise<WaSession | null> {
  const mem = resolveSession(phoneOrId, orgId, true)
  if (mem?.sock && mem.state === 'connected') return mem
  if (!orgId) return mem

  const dbPhones = await prisma.wa_phone
    .findMany({
      where: { orgId },
      orderBy: [{ isReady: 'desc' }, { connectedAt: 'desc' }, { createdAt: 'desc' }],
    })
    .catch(() => [])

  if (!dbPhones || dbPhones.length === 0) return null

  const cleanTarget = phoneOrId.replace(/\D/g, '')
  const matched =
    dbPhones.find(
      (p) =>
        p.phoneId === phoneOrId ||
        (p.orgPhone && (p.orgPhone === phoneOrId || (cleanTarget && p.orgPhone === cleanTarget))),
    ) ?? dbPhones.find((p) => p.isReady) ?? dbPhones[0]

  if (!matched) return null

  const hasCreds = await hasPairedPostgresCreds(matched.phoneId)
  if (!hasCreds) return null

  const existing = rt.sessions.get(matched.phoneId)
  if (!existing || existing.state === 'disconnected' || !existing.sock) {
    await startSession(matched.phoneId, orgId, matched.orgPhone)
  }

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const cur = rt.sessions.get(matched.phoneId)
    if (cur?.sock && cur.state === 'connected') return cur
    if (cur?.deleted) return null
    await new Promise((r) => setTimeout(r, 200))
  }

  const finalCheck = rt.sessions.get(matched.phoneId)
  return finalCheck?.sock && finalCheck.state === 'connected' ? finalCheck : null
}

export async function sendMessage(
  orgPhone: string,
  chatId: string,
  message: string,
  orgId?: string | null,
): Promise<{ message_id: string }> {
  let s = resolveSession(orgPhone, orgId, true)
  if ((!s?.sock || s.state !== 'connected') && !isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      const delegated = await dispatchWorkerCommand<{ message_id?: string }>({
        orgId,
        phoneId: orgPhone,
        action: 'send_text',
        payload: { orgPhone, chatId, message },
        timeoutMs: 9_000,
      })
      if (delegated.executed && delegated.result?.message_id) {
        return { message_id: delegated.result.message_id }
      }
      throw new Error(
        delegated.executed ? 'WhatsApp phone session not connected' : delegated.reason,
      )
    }
    s = await ensureConnectedSession(orgPhone, orgId)
  }

  if (!s?.sock || s.state !== 'connected') {
    throw new Error('WhatsApp phone session not connected')
  }

  const jid = await resolveRegisteredJid(
    s,
    chatId.includes('@') ? chatId : `${chatId.replace(/\D/g, '')}@s.whatsapp.net`,
  )
  const result = await s.sock.sendMessage(jid, { text: message })
  await s.flushAuthSaves?.().catch(() => {})
  const msgId = result?.key?.id || crypto.randomUUID()

  const record: WaMessageRecord = {
    unique_id: msgId,
    message_id: msgId,
    chat_id: jid,
    org_id: orgId ?? s.orgId,
    org_phone: s.orgPhone || orgPhone,
    sender_phone: `${s.orgPhone || orgPhone}@s.whatsapp.net`,
    sender_name: null,
    body: message,
    message_type: 'chat',
    duration: null,
    timestamp: new Date().toISOString(),
    media_path: null,
    is_deleted: false,
    from_me: true,
    fromMe: true,
    ack: 1,
  }
  pushToBuffer(s.messages, record)
  s.messageMap.set(record.unique_id, record)
  await persistWaMessageRecord(record)

  return { message_id: msgId }
}

export async function sendReply(
  orgPhone: string,
  chatId: string,
  message: string,
  quotedMsgId?: string,
  orgId?: string | null,
): Promise<{ message_id: string }> {
  let s = resolveSession(orgPhone, orgId, true)
  if ((!s?.sock || s.state !== 'connected') && !isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      const delegated = await dispatchWorkerCommand<{ message_id?: string }>({
        orgId,
        phoneId: orgPhone,
        action: 'send_text',
        payload: { orgPhone, chatId, message, quotedMsgId: quotedMsgId ?? null },
        timeoutMs: 9_000,
      })
      if (delegated.executed && delegated.result?.message_id) {
        return { message_id: delegated.result.message_id }
      }
      throw new Error(
        delegated.executed ? 'WhatsApp phone session not connected' : delegated.reason,
      )
    }
    s = await ensureConnectedSession(orgPhone, orgId)
  }

  if (!s?.sock || s.state !== 'connected') {
    throw new Error('WhatsApp phone session not connected')
  }
  const jid = await resolveRegisteredJid(
    s,
    chatId.includes('@') ? chatId : `${chatId.replace(/\D/g, '')}@s.whatsapp.net`,
  )
  const quoted = quotedMsgId ? s.messageMap.get(quotedMsgId) : null
  const result = await s.sock.sendMessage(
    jid,
    { text: message },
    quoted
      ? {
          quoted: {
            key: { remoteJid: jid, id: quotedMsgId, fromMe: quoted.fromMe },
            message: { conversation: quoted.body },
          } as never,
        }
      : undefined,
  )
  await s.flushAuthSaves?.().catch(() => {})
  const msgId = result?.key?.id || crypto.randomUUID()
  const record: WaMessageRecord = {
    unique_id: msgId,
    message_id: msgId,
    chat_id: jid,
    org_id: orgId ?? s.orgId,
    org_phone: s.orgPhone || orgPhone,
    sender_phone: `${s.orgPhone || orgPhone}@s.whatsapp.net`,
    sender_name: null,
    body: message,
    message_type: 'chat',
    duration: null,
    timestamp: new Date().toISOString(),
    media_path: null,
    is_deleted: false,
    from_me: true,
    fromMe: true,
    ack: 1,
    quoted_id: quotedMsgId ?? null,
  }
  pushToBuffer(s.messages, record)
  s.messageMap.set(record.unique_id, record)
  await persistWaMessageRecord(record)
  return { message_id: msgId }
}

export async function sendReaction(
  orgPhone: string,
  messageId: string,
  chatId: string,
  emoji: string,
  orgId?: string | null,
) {
  let s = resolveSession(orgPhone, orgId, true)
  if ((!s?.sock || s.state !== 'connected') && !isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (!workerStatus.online) {
      s = await ensureConnectedSession(orgPhone, orgId)
    }
  }
  if (!s?.sock || s.state !== 'connected') {
    throw new Error('WhatsApp phone session not connected')
  }
  const jid = chatId.includes('@') ? chatId : `${chatId.replace(/\D/g, '')}@s.whatsapp.net`
  await s.sock.sendMessage(jid, {
    react: { text: emoji, key: { remoteJid: jid, id: messageId } },
  })
  await s.flushAuthSaves?.().catch(() => {})
  return { success: true }
}

export async function sendMedia(
  orgPhone: string,
  chatId: string,
  mediaType: string,
  url: string,
  caption?: string,
  filename?: string,
  orgId?: string | null,
  durationSec?: number | null,
): Promise<{ message_id: string }> {
  const vaultResolved = await resolveVaultBufferFromUrl(url)
  const safeExternalUrl = vaultResolved ? null : assertSafeOutboundUrl(url)

  let s = resolveSession(orgPhone, orgId, true)
  if ((!s?.sock || s.state !== 'connected') && !isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (workerStatus.online) {
      const delegated = await dispatchWorkerCommand<{ message_id?: string }>({
        orgId,
        phoneId: orgPhone,
        action: 'send_media',
        payload: {
          orgPhone,
          chatId,
          mediaType,
          url: safeExternalUrl ? safeExternalUrl.toString() : url,
          caption,
          filename,
          durationSec: durationSec ?? null,
        },
        timeoutMs: 12_000,
      })
      if (delegated.executed && delegated.result?.message_id) {
        return { message_id: delegated.result.message_id }
      }
      throw new Error(
        delegated.executed ? 'WhatsApp phone session not connected' : delegated.reason,
      )
    }
    s = await ensureConnectedSession(orgPhone, orgId)
  }

  if (!s?.sock || s.state !== 'connected') {
    throw new Error('WhatsApp phone session not connected')
  }
  const jid = await resolveRegisteredJid(
    s,
    chatId.includes('@') ? chatId : `${chatId.replace(/\D/g, '')}@s.whatsapp.net`,
  )

  let mediaSource: { url: string } | Buffer
  let resolvedMime = 'application/octet-stream'
  let resolvedFileName = filename || 'attachment'

  if (vaultResolved) {
    mediaSource = vaultResolved.buffer
    resolvedMime = vaultResolved.mimeType
    resolvedFileName = filename || vaultResolved.fileName
  } else {
    const safeUrlStr = safeExternalUrl!.toString()
    mediaSource = { url: safeUrlStr }
    const MAX_SIZE = 50 * 1024 * 1024
    const headResp = await fetch(safeUrlStr, {
      method: 'HEAD',
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      const causeMsg =
        err && typeof err === 'object' && 'cause' in err && (err as { cause?: unknown }).cause instanceof Error
          ? ((err as { cause: Error }).cause.message || '')
          : ''
      if (/redirect/i.test(msg) || /redirect/i.test(causeMsg)) {
        throw new UnsafeOutboundUrlError('Invalid outbound URL: redirects are blocked on external media fetches')
      }
      return null
    })
    if (headResp) {
      const len = parseInt(headResp.headers.get('content-length') || '0', 10)
      if (len > MAX_SIZE) throw new Error('Media file exceeds 50 MB limit')
      const ct = headResp.headers.get('content-type')
      if (ct) resolvedMime = ct
    }
  }

  const effectiveDuration =
    typeof durationSec === 'number' && Number.isFinite(durationSec)
      ? Math.round(durationSec)
      : vaultResolved?.durationSec ?? null

  const normalizedType = mediaType.toLowerCase()
  const payload =
    normalizedType === 'image'
      ? { image: mediaSource, caption: caption || '' }
      : normalizedType === 'ptt'
        ? {
            audio: mediaSource,
            mimetype: resolvedMime.startsWith('audio/') ? resolvedMime : 'audio/ogg; codecs=opus',
            ptt: true,
            ...(effectiveDuration ? { seconds: effectiveDuration } : {}),
          }
        : normalizedType === 'audio'
          ? {
              audio: mediaSource,
              mimetype: resolvedMime.startsWith('audio/') ? resolvedMime : 'audio/mpeg',
              ptt: false,
              ...(effectiveDuration ? { seconds: effectiveDuration } : {}),
            }
          : normalizedType === 'video'
            ? { video: mediaSource, caption: caption || '' }
            : {
                document: mediaSource,
                fileName: resolvedFileName,
                caption: caption || '',
                mimetype: resolvedMime,
              }

  const result = await s.sock.sendMessage(jid, payload as never)
  const msgId = result?.key?.id || crypto.randomUUID()

  if (normalizedType === 'ptt' && caption?.trim()) {
    await s.sock.sendMessage(jid, { text: caption.trim() }).catch(() => {})
  }
  await s.flushAuthSaves?.().catch(() => {})

  const record: WaMessageRecord = {
    unique_id: msgId,
    message_id: msgId,
    chat_id: jid,
    org_id: orgId ?? s.orgId,
    org_phone: s.orgPhone || orgPhone,
    sender_phone: `${s.orgPhone || orgPhone}@s.whatsapp.net`,
    sender_name: null,
    body:
      caption?.trim() ||
      (normalizedType === 'ptt'
        ? '🎙️ Voice note'
        : `📎 ${resolvedFileName}`),
    message_type: normalizedType,
    duration: effectiveDuration,
    timestamp: new Date().toISOString(),
    media_path: safeExternalUrl ? safeExternalUrl.toString() : url,
    is_deleted: false,
    from_me: true,
    fromMe: true,
    ack: 1,
  }
  pushToBuffer(s.messages, record)
  s.messageMap.set(record.unique_id, record)
  await persistWaMessageRecord(record)

  return { message_id: msgId }
}

export async function contactCheck(
  orgPhone: string,
  contactIds: string[],
  orgId?: string | null,
) {
  let s = resolveSession(orgPhone, orgId, true)
  if ((!s?.sock || s.state !== 'connected') && !isDedicatedWorkerProcess() && orgId) {
    const workerStatus = await getActiveWorkerStatus()
    if (!workerStatus.online) {
      s = await ensureConnectedSession(orgPhone, orgId)
    }
  }
  if (!s?.sock || s.state !== 'connected') {
    throw new Error('WhatsApp phone session not connected')
  }
  const numbers = contactIds.map((id) => id.replace(/@.+$/, '').replace(/\D/g, ''))
  const results = await s.sock.onWhatsApp(...numbers)
  return contactIds.map((id) => {
    const num = id.replace(/@.+$/, '').replace(/\D/g, '')
    const found = Array.isArray(results) ? results.find((r) => r.jid?.startsWith(num)) : null
    return { id, exists: Boolean(found?.exists), jid: found?.jid || null }
  })
}

export async function fetchChat(chatId: string, orgPhone: string, orgId?: string | null) {
  const s = resolveSession(orgPhone, orgId, true)
  if (s?.sock && s.state === 'connected' && isJidGroup(chatId)) {
    const meta = await s.sock.groupMetadata(chatId)
    const members = Object.fromEntries(
      meta.participants.map((p) => [p.id, { admin: p.admin || null }]),
    )
    return {
      chat_id: chatId,
      chat_type: 'group',
      chat_name: meta.subject,
      chat_image: null,
      members,
      org_phone: s.orgPhone || orgPhone,
    }
  }
  const jid = chatId.includes('@') ? chatId : `${chatId.replace(/\D/g, '')}@s.whatsapp.net`
  return {
    chat_id: jid,
    chat_type: isJidGroup(jid) ? 'group' : 'user',
    chat_name: jid.split('@')[0],
    chat_image: null,
    members: { [jid]: {} },
    org_phone: s?.orgPhone || orgPhone,
  }
}

export function fetchMessage(messageId: string, orgPhone: string, orgId?: string | null) {
  const s = resolveSession(orgPhone, orgId, true)
  const msg = s?.messageMap.get(messageId) || null
  if (msg?.is_deleted) return null
  return msg
}

export function listMessages(
  orgPhone: string,
  startTime?: string,
  endTime?: string,
  orgId?: string | null,
) {
  const s = resolveSession(orgPhone, orgId, true)
  if (!s) return []
  const minMs = startTime ? new Date(startTime).getTime() : 0
  const maxMs = endTime ? new Date(endTime).getTime() : Number.MAX_SAFE_INTEGER
  return s.messages.filter((m) => {
    if (m.is_deleted) return false
    const t = new Date(m.timestamp).getTime()
    return t >= minMs && t <= maxMs
  })
}

export function listNotifications(
  orgPhone: string,
  startTime?: string,
  endTime?: string,
  orgId?: string | null,
) {
  const s = resolveSession(orgPhone, orgId, true)
  if (!s) return []
  const minMs = startTime ? new Date(startTime).getTime() : 0
  const maxMs = endTime ? new Date(endTime).getTime() : Number.MAX_SAFE_INTEGER
  return s.notifications.filter((n) => {
    const t = new Date(n.timestamp).getTime()
    return t >= minMs && t <= maxMs
  })
}

export async function processDueScheduledMessages(): Promise<{
  sent: number
  deferred: number
  failed: number
}> {
  const due = await prisma.wa_scheduled_message
    .findMany({
      where: {
        status: { in: ['pending', 'awaiting_phone'] },
        scheduledAt: { lte: new Date() },
      },
      take: 25,
    })
    .catch(() => [])

  const { executeWaScheduledJob } = await import('@/lib/queues/whatsapp.worker')
  let sent = 0
  let deferred = 0
  let failed = 0

  for (const item of due) {
    try {
      const outcome = await executeWaScheduledJob({
        id: item.id,
        orgId: item.orgId,
        chatId: item.chatId,
        orgPhone: item.orgPhone,
        message: item.message,
      })
      if (outcome?.status === 'sent') {
        sent++
      } else {
        deferred++
      }
    } catch {
      failed++
    }
  }
  return { sent, deferred, failed }
}

export const sessionService = {
  bootstrap,
  startSession,
  evictDisplacedSession,
  createPhone,
  deletePhone,
  resetPhone,
  restartPhone,
  getAllPhones,
  getAllPhonesMerged,
  getPhone,
  getQrCode,
  getQrCodeAsync,
  renderQrDataUrl,
  requestPairingCode,
  ensureConnectedSession,
  getSessionByPhone,
  fetchChat,
  fetchMessage,
  listMessages,
  listNotifications,
  sendMessage,
  sendReply,
  sendReaction,
  sendMedia,
  contactCheck,
  processDueScheduledMessages,
  persistWaMessageRecord,
  mirrorWaMessageToUnifiedInbox,
  sessions: rt.sessions,
  smEvents,
}

export default sessionService
