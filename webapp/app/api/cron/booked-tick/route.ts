import { NextRequest, NextResponse } from 'next/server'
import { syncPendingMeterEvents } from '@/lib/billing'
import { pollAllConfiguredImapAccounts } from '@/lib/booked/replyPoller'
import { checkStaleBookedHeartbeats, isBookedEnabled, tickAllBookedAgents } from '@/lib/booked/runner'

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

  const staleAlerts = await checkStaleBookedHeartbeats().catch(() => 0)
  const deadlineMs = Date.now() + 50_000
  const imapPoll = await pollAllConfiguredImapAccounts().catch((err) => {
    console.error('[booked-tick] IMAP poll error:', err)
    return []
  })

  const tick = await tickAllBookedAgents(deadlineMs)
  const meterSync = await syncPendingMeterEvents({ limit: 100 })

  return NextResponse.json({ ok: true, staleAlerts, imapPoll, meterSync, tick })
}
