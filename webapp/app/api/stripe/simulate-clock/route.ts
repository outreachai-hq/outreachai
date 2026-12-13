import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { checkRateLimit } from '@/lib/rateLimit'
import {
  isStripeConfigured,
  isStripeTestMode,
  runInteractiveTestClockSimulation,
} from '@/lib/billing'

export const runtime = 'nodejs'
export const maxDuration = 180

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!isStripeConfigured() || !isStripeTestMode()) {
    return NextResponse.json(
      { error: 'Test Clock simulation requires a Stripe Test Mode key (sk_test_...).' },
      { status: 403 },
    )
  }

  const rl = checkRateLimit(`simclock:${session.user.id}`, 3, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Simulation rate limit reached. Wait a moment before running again.' },
      { status: 429 },
    )
  }

  const body = await req.json().catch(() => ({}))

  try {
    const result = await runInteractiveTestClockSimulation({
      leadsCount: body?.leadsCount ? Number(body.leadsCount) : undefined,
      repliesCount: body?.repliesCount ? Number(body.repliesCount) : undefined,
      meetingsCount: body?.meetingsCount ? Number(body.meetingsCount) : undefined,
      prepaidCreditCents: body?.prepaidCreditCents ? Number(body.prepaidCreditCents) : undefined,
    })
    return NextResponse.json(result)
  } catch (err) {
    console.error('[stripe/simulate-clock] error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Test Clock simulation failed' },
      { status: 500 },
    )
  }
}
