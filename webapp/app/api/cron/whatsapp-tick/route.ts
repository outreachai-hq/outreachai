import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import { executeWaScheduledJob, executeWaWebhookJob } from '@/lib/queues/whatsapp.worker'

export const dynamic = 'force-dynamic'

async function handleCron(req: NextRequest) {
  const cronSecret = cleanEnvSecret(process.env.CRON_SECRET)
  if (!cronSecret && process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 })
  }

  if (cronSecret) {
    const authHeader = req.headers.get('authorization') ?? ''
    const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8')
    const provided = Buffer.from(authHeader, 'utf8')
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  const now = new Date()

  // 1. Execute due scheduled WhatsApp messages
  const dueScheduled = await prisma.wa_scheduled_message.findMany({
    where: {
      status: { in: ['pending', 'awaiting_phone'] },
      scheduledAt: { lte: now },
    },
    take: 25,
    orderBy: { scheduledAt: 'asc' },
  })

  let scheduledSent = 0
  let scheduledDeferred = 0
  let scheduledFailed = 0
  for (const s of dueScheduled) {
    try {
      const outcome = await executeWaScheduledJob({
        id: s.id,
        orgId: s.orgId,
        chatId: s.chatId,
        orgPhone: s.orgPhone,
        message: s.message,
      })
      if (outcome?.status === 'sent') {
        scheduledSent++
      } else {
        scheduledDeferred++
      }
    } catch {
      scheduledFailed++
    }
  }

  // 2. Process pending outbound webhook retries
  const dueRetries = await prisma.wa_webhook_retry.findMany({
    where: {
      status: 'pending',
      attempts: { lt: 5 },
      OR: [{ nextRetry: null }, { nextRetry: { lte: now } }],
    },
    include: { webhook: { include: { org: true } } },
    take: 25,
  })

  let webhooksDelivered = 0
  for (const r of dueRetries) {
    try {
      await executeWaWebhookJob({
        url: r.webhook.url,
        secret: r.webhook.secret,
        signingKey: r.webhook.org?.webhookSigningKey ?? null,
        eventType: r.eventType,
        payload: (r.payload ?? {}) as Record<string, unknown>,
        orgId: r.webhook.orgId,
      })
      await prisma.wa_webhook_retry.update({
        where: { id: r.id },
        data: { status: 'delivered', lastError: null },
      })
      webhooksDelivered++
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Retry failed'
      const isBlockedUrl = /invalid outbound url/i.test(errMsg)
      const nextAttempts = r.attempts + 1
      await prisma.wa_webhook_retry.update({
        where: { id: r.id },
        data: {
          attempts: nextAttempts,
          status: isBlockedUrl || nextAttempts >= 5 ? 'dead' : 'pending',
          lastError: errMsg,
          nextRetry: new Date(Date.now() + Math.pow(2, nextAttempts) * 30_000),
        },
      })
    }
  }

  // 3. Drip-send due anti-ban Broadcast recipients
  const { waBroadcastService } = await import('@/lib/whatsapp/broadcastService')
  const broadcastResult = await waBroadcastService.processDueRecipients(20).catch(() => ({
    processed: 0,
    sent: 0,
    deferred: 0,
  }))

  return NextResponse.json({
    ok: true,
    scheduledProcessed: dueScheduled.length,
    scheduledSent,
    scheduledDeferred,
    scheduledFailed,
    webhookRetriesProcessed: dueRetries.length,
    webhooksDelivered,
    broadcasts: broadcastResult,
  })
}

export const GET = handleCron
export const POST = handleCron
