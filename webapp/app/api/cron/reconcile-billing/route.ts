import { NextRequest, NextResponse } from 'next/server'
import { reconcileAllBalances, syncPendingMeterEvents } from '@/lib/billing'
import { checkStaleBookedHeartbeats } from '@/lib/booked/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const authHeader = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // This route runs on Vercel's own daily cron, independent of the external
  // booked-tick scheduler — so it is the watchdog that notices if that scheduler
  // has stopped entirely (booked-tick cannot alert about itself not running).
  const [meterSync, reconciliation, staleAgents] = await Promise.all([
    syncPendingMeterEvents({ limit: 100 }),
    reconcileAllBalances(),
    checkStaleBookedHeartbeats().catch(() => 0),
  ])

  const hasMismatch = reconciliation.mismatches.length > 0
  return NextResponse.json(
    { ok: !hasMismatch, meterSync, reconciliation, staleAgents },
    { status: hasMismatch ? 500 : 200 },
  )
}
