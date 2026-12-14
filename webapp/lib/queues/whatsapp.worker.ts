import crypto from 'crypto'
import { Worker } from 'bullmq'
import { prisma } from '@/lib/prisma'
import { redisConnection } from './redis'
import type { WaAiReplyJob, WaScheduledJob, WaWebhookJob } from './whatsapp.queue'

export async function executeWaWebhookJob(data: WaWebhookJob): Promise<void> {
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
    const res = await fetch(data.url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      throw new Error(`Webhook ${data.url} returned HTTP ${res.status}`)
    }
  } catch (err) {
    if (data.webhookId) {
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

export async function executeWaScheduledJob(data: WaScheduledJob): Promise<void> {
  const row = await prisma.wa_scheduled_message.findUnique({ where: { id: data.id } })
  if (!row || row.status !== 'pending') return

  const { sessionService } = await import('@/lib/whatsapp')
  try {
    if (row.mediaUrl) {
      await sessionService.sendMedia(
        data.orgPhone,
        data.chatId,
        row.mediaType || 'document',
        row.mediaUrl,
        data.message,
        row.mediaFilename || undefined,
        data.orgId,
      )
    } else {
      await sessionService.sendMessage(data.orgPhone, data.chatId, data.message, data.orgId)
    }
    await prisma.wa_scheduled_message.update({
      where: { id: data.id },
      data: { status: 'sent', sentAt: new Date(), error: null },
    })
  } catch (err) {
    await prisma.wa_scheduled_message.update({
      where: { id: data.id },
      data: {
        status: 'failed',
        error: err instanceof Error ? err.message : 'Scheduled send failed',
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
