import { NextRequest, NextResponse } from 'next/server'
import { syncPendingMeterEvents } from '@/lib/billing'
import { isBookedEnabled, tickAllBookedAgents } from '@/lib/booked/runner'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!isBookedEnabled()) {
    return NextResponse.json({ ok: true, killed: true, message: 'BOOKED_ENABLED=false' })
  }

  const deadlineMs = Date.now() + 50_000
  const [meterSync, tick] = await Promise.all([
    syncPendingMeterEvents({ limit: 100 }),
    tickAllBookedAgents(deadlineMs),
  ])

  return NextResponse.json({ ok: true, meterSync, tick })
}
