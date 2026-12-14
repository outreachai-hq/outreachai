import { Queue } from 'bullmq'
import { redisConnection } from './redis'
import {
  executeWaAiReplyJob,
  executeWaScheduledJob,
  executeWaWebhookJob,
  ensureWhatsAppWorkersStarted,
} from './whatsapp.worker'

export interface WaWebhookJob {
  webhookId?: number
  url: string
  secret?: string | null
  signingKey?: string | null
  eventType: string
  payload: Record<string, unknown>
  orgId?: string | null
}

export interface WaAiReplyJob {
  orgId: string
  chatId: string
  orgPhone: string
  userMessage: string
}

export interface WaScheduledJob {
  id: string
  orgId: string
  chatId: string
  orgPhone: string
  message: string
}

interface WaQueuesState {
  webhookQueue?: Queue<WaWebhookJob>
  aiReplyQueue?: Queue<WaAiReplyJob>
  scheduledQueue?: Queue<WaScheduledJob>
}

const g = globalThis as unknown as { __outreachWaQueues?: WaQueuesState }

function hasRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim()) && process.env.NODE_ENV !== 'test'
}

export function getWaQueues(): Required<WaQueuesState> | null {
  if (!hasRedisConfigured()) return null

  if (!g.__outreachWaQueues) {
    g.__outreachWaQueues = {}
  }

  if (!g.__outreachWaQueues.webhookQueue) {
    g.__outreachWaQueues.webhookQueue = new Queue<WaWebhookJob>('wa-webhook', {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: { count: 100 },
        removeOnFail: { count: 200 },
      },
    })
  }

  if (!g.__outreachWaQueues.aiReplyQueue) {
    g.__outreachWaQueues.aiReplyQueue = new Queue<WaAiReplyJob>('wa-ai-reply', {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    })
  }

  if (!g.__outreachWaQueues.scheduledQueue) {
    g.__outreachWaQueues.scheduledQueue = new Queue<WaScheduledJob>('wa-scheduled', {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    })
  }

  ensureWhatsAppWorkersStarted()

  return {
    webhookQueue: g.__outreachWaQueues.webhookQueue,
    aiReplyQueue: g.__outreachWaQueues.aiReplyQueue,
    scheduledQueue: g.__outreachWaQueues.scheduledQueue,
  }
}

export async function dispatchWaWebhookJob(job: WaWebhookJob): Promise<{ queued: boolean }> {
  const queues = getWaQueues()
  if (queues) {
    try {
      await queues.webhookQueue.add('deliver', job)
      return { queued: true }
    } catch {
      // Fall through to inline execution if Redis is temporarily unreachable
    }
  }
  await executeWaWebhookJob(job).catch(() => {})
  return { queued: false }
}

export async function dispatchWaAiReplyJob(
  job: WaAiReplyJob,
  delayMs = 0,
): Promise<{ queued: boolean }> {
  const queues = getWaQueues()
  if (queues) {
    try {
      await queues.aiReplyQueue.add('auto-reply', job, delayMs > 0 ? { delay: delayMs } : undefined)
      return { queued: true }
    } catch {
      // Fall through to inline execution
    }
  }
  if (delayMs > 0 && delayMs <= 5_000) {
    setTimeout(() => {
      void executeWaAiReplyJob(job).catch(() => {})
    }, delayMs)
  } else {
    void executeWaAiReplyJob(job).catch(() => {})
  }
  return { queued: false }
}

export async function dispatchWaScheduledJob(
  job: WaScheduledJob,
  scheduledAt: Date,
): Promise<{ queued: boolean }> {
  const delayMs = Math.max(0, scheduledAt.getTime() - Date.now())
  const queues = getWaQueues()
  if (queues) {
    try {
      await queues.scheduledQueue.add('send-scheduled', job, {
        jobId: `sched_${job.id}`,
        delay: delayMs,
      })
      return { queued: true }
    } catch {
      // Fall through — /api/cron/whatsapp-tick & 24/7 worker sweep will execute due DB rows
    }
  }
  if (delayMs === 0) {
    void executeWaScheduledJob(job).catch(() => {})
  }
  return { queued: false }
}

export async function removeWaScheduledJob(id: string): Promise<void> {
  const queues = getWaQueues()
  if (!queues) return
  try {
    const job = await queues.scheduledQueue.getJob(`sched_${id}`)
    if (job) {
      await job.remove()
    }
  } catch {
    // Non-fatal if job already ran or removed
  }
}
