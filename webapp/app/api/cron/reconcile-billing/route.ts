import { NextRequest, NextResponse } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { prisma } from '@/lib/prisma'
import { reconcileAllBalances, syncPendingMeterEvents } from '@/lib/billing'

export const runtime = 'nodejs'
export const maxDuration = 60

const STALE_HEARTBEAT_MS = 20 * 60 * 1000

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const staleCutoff = new Date(Date.now() - STALE_HEARTBEAT_MS)

  const [meterSync, reconciliation, staleRunningAgents] = await Promise.all([
    syncPendingMeterEvents({ limit: 100 }),
    reconcileAllBalances(),
    prisma.bookedAgent.findMany({
      where: {
        status: 'running',
        OR: [
          { lastTickAt: { lt: staleCutoff } },
          { lastTickAt: null, createdAt: { lt: staleCutoff } },
        ],
      },
      select: { id: true, userId: true, lastTickAt: true },
    }),
  ])

  if (staleRunningAgents.length > 0) {
    Sentry.captureMessage(
      `[booked/heartbeat] ${staleRunningAgents.length} running BookedAgent(s) have not ticked in >20 minutes`,
      'warning',
    )
  }

  const hasMismatch = reconciliation.mismatches.length > 0
  return NextResponse.json(
    {
      ok: !hasMismatch,
      meterSync,
      reconciliation,
      staleHeartbeatCount: staleRunningAgents.length,
    },
    { status: hasMismatch ? 500 : 200 },
  )
}
