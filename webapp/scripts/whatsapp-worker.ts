/**
 * 24/7 Persistent Native WhatsApp Baileys & BullMQ Worker Daemon
 *
 * Keeps multi-device Baileys QR sockets connected continuously, maintains a
 * single-leader PostgreSQL lease lock (preventing 440 connectionReplaced stream
 * conflicts with Vercel Serverless), executes real-time commands from the
 * Shared Neon PostgreSQL Command Bus (`wa_worker_commands`), and sweeps due
 * meeting reminders & anti-ban broadcasts hands-free.
 *
 * Usage:
 *   DATABASE_URL=... ENCRYPTION_KEY=... npm run worker:whatsapp
 *   Optional health endpoint: WA_WORKER_PORT=8080 -> GET /healthz
 */

import crypto from 'crypto'
import http from 'http'
import os from 'os'

const workerId =
  process.env.WA_WORKER_ID?.trim() ||
  `worker_${os.hostname().replace(/[^\w-]/g, '')}_${process.pid}_${crypto.randomBytes(3).toString('hex')}`

process.env.WA_DEDICATED_WORKER = '1'
process.env.WA_WORKER_ID = workerId

import { prisma } from '@/lib/prisma'
import { ensureWhatsAppWorkersStarted, executeWaWebhookJob } from '@/lib/queues/whatsapp.worker'
import {
  acquirePhoneSocketLease,
  reclaimStaleWorkerCommands,
  sessionService,
  waBroadcastService,
  WORKER_HEARTBEAT_INTERVAL_MS,
  WORKER_LEASE_TTL_MS,
  WORKER_STALE_COMMAND_MS,
} from '@/lib/whatsapp'

let processedCommands = 0
let shuttingDown = false
const startedAt = new Date()

async function pulseHeartbeat() {
  const now = new Date()
  const leaseExpiresAt = new Date(now.getTime() + WORKER_LEASE_TTL_MS)

  // Renew per-phone single-leader socket leases first and evict any displaced socket
  const currentPhones = sessionService.getAllPhones()
  for (const p of currentPhones) {
    const renewed = await acquirePhoneSocketLease(
      p.phone_id,
      workerId,
      WORKER_LEASE_TTL_MS,
    ).catch(() => false)
    if (!renewed) {
      sessionService.evictDisplacedSession(p.phone_id)
    }
  }

  const allPhones = sessionService.getAllPhones()
  const connectedCount = allPhones.filter((p) => p.is_ready).length

  await prisma.wa_worker_node
    .upsert({
      where: { workerId },
      create: {
        workerId,
        hostname: os.hostname(),
        pid: process.pid,
        version: '1.0.0',
        status: 'online',
        connectedPhones: connectedCount,
        processedCommands,
        startedAt,
        lastHeartbeatAt: now,
        leaseExpiresAt,
      },
      update: {
        status: 'online',
        connectedPhones: connectedCount,
        processedCommands,
        lastHeartbeatAt: now,
        leaseExpiresAt,
      },
    })
    .catch((err) => {
      console.error('[wa-worker] heartbeat error:', err instanceof Error ? err.message : err)
    })
}

async function executeSingleCommand(row: {
  id: string
  orgId: string
  phoneId: string | null
  action: string
  payload: unknown
}) {
  const payload = (row.payload && typeof row.payload === 'object' ? row.payload : {}) as Record<
    string,
    unknown
  >
  const phoneId = row.phoneId || String(payload.orgPhone || 'default')

  switch (row.action) {
    case 'start_session': {
      await sessionService.startSession(
        phoneId,
        row.orgId,
        typeof payload.knownOrgPhone === 'string' ? payload.knownOrgPhone : null,
      )
      for (let i = 0; i < 7; i++) {
        const cur = sessionService.getPhone(phoneId, row.orgId)
        if (cur?.qr_code || cur?.is_ready) break
        await new Promise((r) => setTimeout(r, 300))
      }
      return { phone: sessionService.getPhone(phoneId, row.orgId) }
    }
    case 'restart_session': {
      await sessionService.restartPhone(phoneId, row.orgId)
      return { ok: true }
    }
    case 'reset_session': {
      await sessionService.resetPhone(phoneId, row.orgId)
      return { ok: true }
    }
    case 'delete_session': {
      await sessionService.deletePhone(phoneId, row.orgId)
      return { ok: true }
    }
    case 'request_pairing_code': {
      const code = await sessionService.requestPairingCode(
        phoneId,
        String(payload.phoneNumber || ''),
        row.orgId,
      )
      return { code }
    }
    case 'send_text': {
      const chatId = String(payload.chatId || '')
      const message = String(payload.message || '')
      const quotedMsgId =
        typeof payload.quotedMsgId === 'string' && payload.quotedMsgId ? payload.quotedMsgId : undefined
      const res = quotedMsgId
        ? await sessionService.sendReply(phoneId, chatId, message, quotedMsgId, row.orgId)
        : await sessionService.sendMessage(phoneId, chatId, message, row.orgId)
      return res
    }
    case 'send_media': {
      const res = await sessionService.sendMedia(
        phoneId,
        String(payload.chatId || ''),
        String(payload.mediaType || 'document'),
        String(payload.url || ''),
        typeof payload.caption === 'string' ? payload.caption : undefined,
        typeof payload.filename === 'string' ? payload.filename : undefined,
        row.orgId,
        typeof payload.durationSec === 'number' ? payload.durationSec : null,
      )
      return res
    }
    default:
      throw new Error(`Unsupported worker action: ${row.action}`)
  }
}

let drainingCommands = false
async function drainPendingCommands() {
  if (drainingCommands || shuttingDown) return
  drainingCommands = true
  try {
    // Reclaim any stale commands stuck in `processing` > 60s from crashed worker instances
    await reclaimStaleWorkerCommands(WORKER_STALE_COMMAND_MS)

    const pending = await prisma.wa_worker_command.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: 15,
    })

    for (const row of pending) {
      const claimed = await prisma.wa_worker_command.updateMany({
        where: { id: row.id, status: 'pending' },
        data: { status: 'processing', workerId },
      })
      if (claimed.count === 0) continue

      try {
        const result = await executeSingleCommand(row)
        processedCommands++
        await prisma.wa_worker_command.update({
          where: { id: row.id },
          data: {
            status: 'completed',
            result: JSON.parse(JSON.stringify(result ?? {})),
            completedAt: new Date(),
            error: null,
          },
        })
      } catch (err) {
        await prisma.wa_worker_command.update({
          where: { id: row.id },
          data: {
            status: 'failed',
            error: err instanceof Error ? err.message : String(err),
            completedAt: new Date(),
          },
        })
      }
    }
  } catch (err) {
    console.error('[wa-worker] command drain error:', err instanceof Error ? err.message : err)
  } finally {
    drainingCommands = false
  }
}

async function retryDueWebhooks() {
  const now = new Date()
  const due = await prisma.wa_webhook_retry.findMany({
    where: {
      status: 'pending',
      attempts: { lt: 5 },
      OR: [{ nextRetry: null }, { nextRetry: { lte: now } }],
    },
    include: { webhook: { include: { org: true } } },
    take: 20,
  })

  for (const r of due) {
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
}

async function runScheduledAndBroadcastSweep() {
  if (shuttingDown) return
  try {
    await Promise.all([
      sessionService.processDueScheduledMessages(),
      waBroadcastService.processDueRecipients(20),
      retryDueWebhooks(),
    ])
  } catch (err) {
    console.error('[wa-worker] sweep error:', err instanceof Error ? err.message : err)
  }
}

function startOptionalHealthServer() {
  const rawPort = process.env.WA_WORKER_PORT || process.env.PORT
  if (!rawPort) return null
  const port = Number(rawPort)
  if (!Number.isFinite(port) || port <= 0) return null

  const server = http.createServer((req, res) => {
    if (req.url === '/health' || req.url === '/healthz' || req.url === '/') {
      const phones = sessionService.getAllPhones()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          status: 'healthy',
          workerId,
          hostname: os.hostname(),
          connectedPhones: phones.filter((p) => p.is_ready).length,
          totalPhones: phones.length,
          processedCommands,
          uptimeSec: Math.round((Date.now() - startedAt.getTime()) / 1000),
        }),
      )
      return
    }
    res.writeHead(404)
    res.end('Not found')
  })

  server.listen(port, '0.0.0.0', () => {
    console.log(`[wa-worker] health server listening on :${port}/healthz`)
  })
  return server
}

async function main() {
  console.log(`[wa-worker] starting 24/7 Baileys worker (${workerId})...`)
  await pulseHeartbeat()
  await sessionService.bootstrap()
  ensureWhatsAppWorkersStarted()

  const healthServer = startOptionalHealthServer()

  const hbTimer = setInterval(() => {
    void pulseHeartbeat()
  }, WORKER_HEARTBEAT_INTERVAL_MS)

  const cmdTimer = setInterval(() => {
    void drainPendingCommands()
  }, 1_000)

  const sweepTimer = setInterval(() => {
    void runScheduledAndBroadcastSweep()
  }, 15_000)

  // Clean up old completed/failed/cancelled commands > 24h periodically
  const gcTimer = setInterval(() => {
    const cutoff = new Date(Date.now() - 24 * 3600_000)
    void prisma.wa_worker_command
      .deleteMany({
        where: {
          status: { in: ['completed', 'failed', 'cancelled'] },
          createdAt: { lt: cutoff },
        },
      })
      .catch(() => {})
  }, 3600_000)

  const shutdown = async (sig: string) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[wa-worker] received ${sig}, draining cleanly...`)
    clearInterval(hbTimer)
    clearInterval(cmdTimer)
    clearInterval(sweepTimer)
    clearInterval(gcTimer)
    healthServer?.close()

    await prisma.wa_worker_node
      .update({
        where: { workerId },
        data: { status: 'offline', leaseExpiresAt: new Date() },
      })
      .catch(() => {})

    await prisma.wa_phone
      .updateMany({
        where: { leaseOwnerId: workerId },
        data: { leaseOwnerId: null, leaseExpiresAt: null },
      })
      .catch(() => {})

    await prisma.$disconnect().catch(() => {})
    process.exit(0)
  }

  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))

  console.log('[wa-worker] online — listening for Neon PG Command Bus & 24/7 Baileys events.')
}

main().catch((err) => {
  console.error('[wa-worker] fatal startup error:', err)
  process.exit(1)
})
