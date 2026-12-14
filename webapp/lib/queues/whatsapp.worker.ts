import crypto from 'crypto'
import { Worker } from 'bullmq'
import { prisma } from '@/lib/prisma'
import { assertSafeOutboundUrl, UnsafeOutboundUrlError } from '@/lib/whatsapp/urlSafety'
import { redisConnection } from './redis'
import type { WaAiReplyJob, WaScheduledJob, WaWebhookJob } from './whatsapp.queue'

const AWAITING_PHONE_ERROR =
  'Awaiting connected WhatsApp QR phone — or send manually via WhatsApp Web'

export async function executeWaWebhookJob(data: WaWebhookJob): Promise<void> {
  // Enforce SSRF protection right before outbound HTTP dispatch (defends against DB tampering & DNS/IP literals)
  const safeUrl = assertSafeOutboundUrl(data.url)

  const body = JSON.stringify({
    event: data.eventType,
    org_id: data.orgId ?? null,
    timestamp: new Date().toISOString(),
    data: data.payload,
  })

  const keyToSign = data.signingKey || data.secret
  const sig = keyToSign
    ? 'sha256=' + crypto.createHmac('sha256', keyToSign).update(body).digest('hex')
    : ''

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (sig) {
    headers['X-Periskope-Signature'] = sig
    headers['X-OutreachAI-Signature'] = sig
  }

  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      throw new Error(`Webhook ${safeUrl.toString()} returned HTTP ${res.status}`)
    }
  } catch (err) {
    if (data.webhookId && !(err instanceof UnsafeOutboundUrlError)) {
      await prisma.wa_webhook_retry
        .create({
          data: {
            webhookId: data.webhookId,
            eventType: data.eventType,
            payload: JSON.parse(JSON.stringify(data.payload)),
            attempts: 1,
            lastError: err instanceof Error ? err.message : 'Webhook delivery failed',
            nextRetry: new Date(Date.now() + 60_000),
            status: 'pending',
          },
        })
        .catch(() => {})
    }
    throw err
  }
}

export async function executeWaAiReplyJob(data: WaAiReplyJob): Promise<void> {
  const { whatsappService, sessionService } = await import('@/lib/whatsapp')
  const config = await whatsappService.getAiConfig(data.orgId)
  if (!config?.enabled) return

  const reply = await whatsappService.generateAiAutoReply(data.orgId, data.userMessage)
  if (!reply?.trim()) return

  await sessionService.sendMessage(data.orgPhone, data.chatId, reply.trim(), data.orgId)
}

export async function executeWaScheduledJob(
  data: WaScheduledJob,
): Promise<{ status: 'sent' | 'awaiting_phone' | 'skipped' | 'noop' }> {
  const row = await prisma.wa_scheduled_message.findUnique({ where: { id: data.id } })
  if (!row || (row.status !== 'pending' && row.status !== 'awaiting_phone')) {
    return { status: 'noop' }
  }

  const {
    dispatchWorkerCommand,
    getWorkerClusterStatus,
    isDedicatedWorkerProcess,
    isPhoneOptedOut,
    sessionService,
  } = await import('@/lib/whatsapp')

  const orgId = row.orgId || data.orgId
  const orgPhone = row.orgPhone || data.orgPhone || 'default'
  const chatId = row.chatId || data.chatId
  const message = row.message || data.message

  // Respect global STOP / opt-out before sending scheduled follow-ups
  if (orgId) {
    const org = await prisma.wa_org
      .findUnique({ where: { id: orgId }, select: { userId: true } })
      .catch(() => null)
    if (org?.userId && (await isPhoneOptedOut(org.userId, chatId))) {
      await prisma.wa_scheduled_message.update({
        where: { id: data.id },
        data: { status: 'skipped', error: 'Recipient opted out (STOP)' },
      })
      return { status: 'skipped' }
    }
  }

  const localSession = sessionService.getSessionByPhone(orgPhone, orgId)
  const hasLocalSocket = Boolean(localSession?.sock && localSession.state === 'connected')

  try {
    if (hasLocalSocket) {
      if (row.mediaUrl) {
        await sessionService.sendMedia(
          orgPhone,
          chatId,
          row.mediaType || 'document',
          row.mediaUrl,
          message,
          row.mediaFilename || undefined,
          orgId,
        )
      } else {
        await sessionService.sendMessage(orgPhone, chatId, message, orgId)
      }
      await prisma.wa_scheduled_message.update({
        where: { id: data.id },
        data: { status: 'sent', sentAt: new Date(), error: null },
      })
      return { status: 'sent' }
    }

    // No in-memory socket on this Lambda/instance: route through workerBus if external 24/7 worker is online
    if (!isDedicatedWorkerProcess() && orgId) {
      const cluster = await getWorkerClusterStatus()
      if (cluster.online) {
        const delegated = row.mediaUrl
          ? await dispatchWorkerCommand<{ message_id?: string }>({
              orgId,
              phoneId: orgPhone,
              action: 'send_media',
              payload: {
                orgPhone,
                chatId,
                mediaType: row.mediaType || 'document',
                url: row.mediaUrl,
                caption: message,
                filename: row.mediaFilename || undefined,
              },
              timeoutMs: 12_000,
            })
          : await dispatchWorkerCommand<{ message_id?: string }>({
              orgId,
              phoneId: orgPhone,
              action: 'send_text',
              payload: { orgPhone, chatId, message },
              timeoutMs: 9_000,
            })

        if (delegated.executed && delegated.result?.message_id) {
          await prisma.wa_scheduled_message.update({
            where: { id: data.id },
            data: { status: 'sent', sentAt: new Date(), error: null },
          })
          return { status: 'sent' }
        }
      }
    }

    // Neither local QR socket nor connected 24/7 worker phone available -> defer cleanly instead of failing
    await prisma.wa_scheduled_message.update({
      where: { id: data.id },
      data: {
        status: 'awaiting_phone',
        error: AWAITING_PHONE_ERROR,
      },
    })
    return { status: 'awaiting_phone' }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Scheduled send failed'
    if (/not connected|did not acknowledge/i.test(errMsg)) {
      await prisma.wa_scheduled_message.update({
        where: { id: data.id },
        data: {
          status: 'awaiting_phone',
          error: AWAITING_PHONE_ERROR,
        },
      })
      return { status: 'awaiting_phone' }
    }

    await prisma.wa_scheduled_message.update({
      where: { id: data.id },
      data: {
        status: 'failed',
        error: errMsg,
      },
    })
    throw err
  }
}

interface WaWorkersGlobal {
  started?: boolean
  webhookWorker?: Worker<WaWebhookJob>
  aiWorker?: Worker<WaAiReplyJob>
  scheduledWorker?: Worker<WaScheduledJob>
}

const g = globalThis as unknown as { __outreachWaWorkers?: WaWorkersGlobal }

export function ensureWhatsAppWorkersStarted(): void {
  if (!process.env.REDIS_URL?.trim() || process.env.NODE_ENV === 'test') return
  if (g.__outreachWaWorkers?.started) return

  const webhookWorker = new Worker<WaWebhookJob>(
    'wa-webhook',
    async (job) => {
      await executeWaWebhookJob(job.data)
    },
    { connection: redisConnection, concurrency: 10 },
  )
  webhookWorker.on('error', () => {})

  const aiWorker = new Worker<WaAiReplyJob>(
    'wa-ai-reply',
    async (job) => {
      await executeWaAiReplyJob(job.data)
    },
    { connection: redisConnection, concurrency: 5 },
  )
  aiWorker.on('error', () => {})

  const scheduledWorker = new Worker<WaScheduledJob>(
    'wa-scheduled',
    async (job) => {
      await executeWaScheduledJob(job.data)
    },
    { connection: redisConnection, concurrency: 3 },
  )
  scheduledWorker.on('error', () => {})

  g.__outreachWaWorkers = {
    started: true,
    webhookWorker,
    aiWorker,
    scheduledWorker,
  }
}

export async function closeWhatsAppWorkers(): Promise<void> {
  const state = g.__outreachWaWorkers
  if (!state?.started) return
  g.__outreachWaWorkers = { started: false }
  await Promise.allSettled([
    state.webhookWorker?.close(),
    state.aiWorker?.close(),
    state.scheduledWorker?.close(),
  ])
}
