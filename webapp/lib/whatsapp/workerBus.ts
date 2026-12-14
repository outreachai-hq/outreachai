import { prisma } from '@/lib/prisma'

export const WORKER_LEASE_TTL_MS = 35_000
export const WORKER_HEARTBEAT_INTERVAL_MS = 10_000
export const WORKER_STALE_COMMAND_MS = 60_000

export type WaWorkerCommandAction =
  | 'start_session'
  | 'restart_session'
  | 'reset_session'
  | 'delete_session'
  | 'request_pairing_code'
  | 'send_text'
  | 'send_media'

export interface WorkerNodeSummary {
  workerId: string
  hostname: string
  pid: number
  version: string
  connectedPhones: number
  processedCommands: number
  startedAt: string
  lastHeartbeatAt: string
  leaseExpiresAt: string
  uptimeSec: number
}

export interface ActiveWorkerStatus {
  online: boolean
  mode: 'dedicated_worker' | 'serverless_fallback'
  worker: WorkerNodeSummary | null
}

export interface WorkerClusterStatus extends ActiveWorkerStatus {
  activeWorkers: number
  totalConnectedPhones: number
  workers: WorkerNodeSummary[]
}

export function isDedicatedWorkerProcess(): boolean {
  return process.env.WA_DEDICATED_WORKER === '1'
}

function formatWorkerNode(
  node: {
    workerId: string
    hostname: string
    pid: number
    version: string
    connectedPhones: number
    processedCommands: number
    startedAt: Date
    lastHeartbeatAt: Date
    leaseExpiresAt: Date
  },
  now: Date,
): WorkerNodeSummary {
  return {
    workerId: node.workerId,
    hostname: node.hostname,
    pid: node.pid,
    version: node.version,
    connectedPhones: node.connectedPhones,
    processedCommands: node.processedCommands,
    startedAt: node.startedAt.toISOString(),
    lastHeartbeatAt: node.lastHeartbeatAt.toISOString(),
    leaseExpiresAt: node.leaseExpiresAt.toISOString(),
    uptimeSec: Math.max(0, Math.round((now.getTime() - node.startedAt.getTime()) / 1000)),
  }
}

export async function getActiveWorkerStatus(): Promise<ActiveWorkerStatus> {
  try {
    const now = new Date()
    const node = await prisma.wa_worker_node.findFirst({
      where: {
        status: 'online',
        leaseExpiresAt: { gt: now },
      },
      orderBy: { lastHeartbeatAt: 'desc' },
    })

    if (!node) {
      return { online: false, mode: 'serverless_fallback', worker: null }
    }

    return {
      online: true,
      mode: 'dedicated_worker',
      worker: formatWorkerNode(node, now),
    }
  } catch {
    return { online: false, mode: 'serverless_fallback', worker: null }
  }
}

export async function getWorkerClusterStatus(): Promise<WorkerClusterStatus> {
  try {
    const now = new Date()
    let rows =
      (await prisma.wa_worker_node
        .findMany({
          where: {
            status: 'online',
            leaseExpiresAt: { gt: now },
          },
          orderBy: { lastHeartbeatAt: 'desc' },
        })
        .catch(() => [])) || []

    if (rows.length === 0) {
      const single = await prisma.wa_worker_node
        .findFirst({
          where: {
            status: 'online',
            leaseExpiresAt: { gt: now },
          },
          orderBy: { lastHeartbeatAt: 'desc' },
        })
        .catch(() => null)
      if (single) rows = [single]
    }

    if (rows.length === 0) {
      return {
        online: false,
        mode: 'serverless_fallback',
        activeWorkers: 0,
        totalConnectedPhones: 0,
        worker: null,
        workers: [],
      }
    }

    const workers = rows.map((n) => formatWorkerNode(n, now))
    const totalConnectedPhones = workers.reduce((sum, w) => sum + (w.connectedPhones || 0), 0)
    return {
      online: true,
      mode: 'dedicated_worker',
      activeWorkers: workers.length,
      totalConnectedPhones,
      worker: workers[0] ?? null,
      workers,
    }
  } catch {
    return {
      online: false,
      mode: 'serverless_fallback',
      activeWorkers: 0,
      totalConnectedPhones: 0,
      worker: null,
      workers: [],
    }
  }
}

/**
 * Reclaims commands left in `processing` state for longer than `staleMs` (default 60s)
 * after an unexpected worker crash or container restart.
 */
export async function reclaimStaleWorkerCommands(
  staleMs = WORKER_STALE_COMMAND_MS,
): Promise<number> {
  try {
    const staleCutoff = new Date(Date.now() - staleMs)
    const res = await prisma.wa_worker_command.updateMany({
      where: {
        status: 'processing',
        createdAt: { lt: staleCutoff },
      },
      data: {
        status: 'pending',
        workerId: null,
      },
    })
    return res?.count ?? 0
  } catch {
    return 0
  }
}

/**
 * Single-leader DB lease lock on `wa_phones` so two replicas or Vercel + Worker
 * never open duplicate Baileys WebSockets (`440 connectionReplaced` protection).
 * Strictly fails CLOSED (`return false`) if PostgreSQL is unreachable.
 */
export async function acquirePhoneSocketLease(
  phoneId: string,
  ownerId: string,
  ttlMs = WORKER_LEASE_TTL_MS,
): Promise<boolean> {
  try {
    const now = new Date()
    const expires = new Date(now.getTime() + ttlMs)
    const updated = await prisma.wa_phone.updateMany({
      where: {
        phoneId,
        OR: [
          { leaseOwnerId: null },
          { leaseOwnerId: ownerId },
          { leaseExpiresAt: null },
          { leaseExpiresAt: { lte: now } },
        ],
      },
      data: {
        leaseOwnerId: ownerId,
        leaseExpiresAt: expires,
      },
    })
    return (updated?.count ?? 0) > 0
  } catch {
    return false
  }
}

export async function releasePhoneSocketLease(phoneId: string, ownerId: string): Promise<void> {
  try {
    await prisma.wa_phone.updateMany({
      where: { phoneId, leaseOwnerId: ownerId },
      data: { leaseOwnerId: null, leaseExpiresAt: null },
    })
  } catch {}
}

/**
 * Enqueues a command on the Shared Neon PostgreSQL Command Bus (`wa_worker_commands`),
 * fires `pg_notify('wa_worker_cmd', id)` for sub-second wakeup, and waits up to `timeoutMs`
 * for the 24/7 Baileys worker to execute and return the result.
 * If the timeout elapses while the command is still `pending`, atomically cancels it so a
 * delayed worker never double-sends after the caller falls back to `wa.me`.
 */
export async function dispatchWorkerCommand<T = Record<string, unknown>>(opts: {
  orgId: string
  phoneId?: string | null
  action: WaWorkerCommandAction
  payload?: Record<string, unknown>
  timeoutMs?: number
}): Promise<{ executed: true; result: T } | { executed: false; reason: string }> {
  const timeoutMs = opts.timeoutMs ?? 8_500

  let cmdId: string
  try {
    const created = await prisma.wa_worker_command.create({
      data: {
        orgId: opts.orgId,
        phoneId: opts.phoneId ?? null,
        action: opts.action,
        payload: JSON.parse(JSON.stringify(opts.payload ?? {})),
        status: 'pending',
      },
    })
    cmdId = created.id
  } catch (err) {
    return {
      executed: false,
      reason: err instanceof Error ? err.message : 'Failed to enqueue worker command',
    }
  }

  try {
    await prisma.$executeRaw`SELECT pg_notify('wa_worker_cmd', ${cmdId})`
  } catch {}

  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 220))
    const row = await prisma.wa_worker_command
      .findUnique({ where: { id: cmdId } })
      .catch(() => null)
    if (!row) break
    if (row.status === 'completed') {
      return { executed: true, result: (row.result ?? {}) as T }
    }
    if (row.status === 'failed') {
      throw new Error(row.error || `Worker command ${opts.action} failed`)
    }
    if (row.status === 'cancelled') {
      break
    }
  }

  // Atomically cancel still-pending command so worker cannot double-send after wa.me fallback
  const cancelled = await prisma.wa_worker_command
    .updateMany({
      where: { id: cmdId, status: 'pending' },
      data: {
        status: 'cancelled',
        error: 'Cancelled after caller timeout to prevent duplicate send',
        completedAt: new Date(),
      },
    })
    .catch(() => ({ count: 0 }))

  if ((cancelled?.count ?? 0) === 0) {
    const finalRow = await prisma.wa_worker_command
      .findUnique({ where: { id: cmdId } })
      .catch(() => null)
    if (finalRow?.status === 'completed') {
      return { executed: true, result: (finalRow.result ?? {}) as T }
    }
    if (finalRow?.status === 'failed') {
      throw new Error(finalRow.error || `Worker command ${opts.action} failed`)
    }
  }

  return {
    executed: false,
    reason: '24/7 worker did not acknowledge command within timeout',
  }
}
