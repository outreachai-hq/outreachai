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
// import { refundOutcome, resolveSessionOrPublicDemoUserId } from '@/lib/billing'
// import { checkRateLimit } from '@/lib/rateLimit'

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => null)
//   const userId = await resolveSessionOrPublicDemoUserId(req, Boolean(body?.publicDemo))
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   const limit = checkRateLimit(`refund:${userId}`, 10, 60_000)
//   if (!limit.allowed) {
//     return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
//   }

//   const outcomeId = typeof body?.outcomeId === 'string' ? body.outcomeId.trim() : ''
//   const reason = typeof body?.reason === 'string' ? body.reason.trim() : undefined

//   if (!outcomeId) {
//     return NextResponse.json({ error: 'outcomeId is required' }, { status: 400 })
//   }

//   const result = await refundOutcome({
//     userId,
//     outcomeId,
//     reason,
//   })

//   if (!result.ok) {
//     return NextResponse.json(
//       { error: 'Outcome not found, already refunded, or older than the 7-day refund window' },
//       { status: 409 },
//     )
//   }

//   return NextResponse.json(result)
// }
