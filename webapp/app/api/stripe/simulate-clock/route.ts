// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { paymentsOffResponse } from '@/lib/billing/paymentsOff'

export async function POST() {
  return paymentsOffResponse()
}

// ===== ORIGINAL PAYMENT CODE =====
// import { NextRequest, NextResponse } from 'next/server'
// import { checkRateLimit } from '@/lib/rateLimit'
// import {
//   isStripeConfigured,
//   isStripeTestMode,
//   resolveSessionOrPublicDemoUserId,
//   runInteractiveTestClockSimulation,
// } from '@/lib/billing'

// export const runtime = 'nodejs'
// export const maxDuration = 180

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => ({}))
//   const userId = await resolveSessionOrPublicDemoUserId(req, Boolean(body?.publicDemo))
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   if (!isStripeConfigured() || !isStripeTestMode()) {
//     return NextResponse.json(
//       { error: 'Test Clock simulation requires a Stripe Test Mode key (sk_test_...).' },
//       { status: 403 },
//     )
//   }

//   const rl = checkRateLimit(`simclock:${userId}`, 3, 60_000)
//   if (!rl.allowed) {
//     return NextResponse.json(
//       { error: 'Simulation rate limit reached. Wait a moment before running again.' },
//       { status: 429 },
//     )
//   }

//   try {
//     const result = await runInteractiveTestClockSimulation({
//       leadsCount: body?.leadsCount ? Number(body.leadsCount) : undefined,
//       repliesCount: body?.repliesCount ? Number(body.repliesCount) : undefined,
//       meetingsCount: body?.meetingsCount ? Number(body.meetingsCount) : undefined,
//       prepaidCreditCents: body?.prepaidCreditCents ? Number(body.prepaidCreditCents) : undefined,
//     })
//     return NextResponse.json(result)
//   } catch (err) {
//     console.error('[stripe/simulate-clock] error:', err)
//     return NextResponse.json(
//       { error: err instanceof Error ? err.message : 'Test Clock simulation failed' },
//       { status: 500 },
//     )
//   }
// }
