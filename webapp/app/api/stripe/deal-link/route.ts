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
// import { prisma } from '@/lib/prisma'
// import { upsertBookedDeal } from '@/lib/booked/meetings'
// import {
//   createDealPaymentLinkAndQuote,
//   isStripeConfigured,
//   resolveSessionOrPublicDemoUserId,
// } from '@/lib/billing'

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => ({}))
//   const publicDemo = Boolean(body?.publicDemo)
//   const userId = await resolveSessionOrPublicDemoUserId(req, publicDemo)
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   const rl = checkRateLimit(`deallink:${userId}`, 15, 60_000)
//   if (!rl.allowed) {
//     return NextResponse.json({ error: 'Too many requests.' }, { status: 429 })
//   }

//   const amountCents = Number(body?.amountCents ?? 250000) // default $2,500 B2B contract
//   if (!Number.isInteger(amountCents) || amountCents < 100) {
//     return NextResponse.json(
//       { error: 'amountCents must be an integer >= 100 ($1.00)' },
//       { status: 400 },
//     )
//   }

//   if (!isStripeConfigured()) {
//     if (!publicDemo) {
//       return NextResponse.json(
//         { error: 'Stripe is not configured yet (set STRIPE_SECRET_KEY).' },
//         { status: 503 },
//       )
//     }
//     const dealTitle =
//       typeof body?.title === 'string' && body.title.trim()
//         ? body.title.trim()
//         : 'Enterprise Prospect — Annual Agreement'
//     const dealId = await upsertBookedDeal({
//       userId,
//       leadName: 'Enterprise Prospect',
//       company: 'NordPay EU',
//       targetStagePattern: /proposal|quote|meeting\s*held|meeting\s*booked/i,
//       fallbackStageName: 'Proposal Sent',
//       activityTitle: `Generated Stripe Payment Link (${dealTitle})`,
//     })
//     await prisma.deal.update({
//       where: { id: dealId },
//       data: {
//         title: dealTitle,
//         value: amountCents / 100,
//         currency: typeof body?.currency === 'string' ? body.currency.toUpperCase() : 'USD',
//       },
//     })
//     return NextResponse.json({
//       url: 'https://buy.stripe.com/test_eVq4gB8pQ7lI4Nyd5G9IQ06',
//       paymentLinkId: `plink_sandbox_${Date.now()}`,
//       quoteId: 'qt_1Um3rzSzfPGk0bK2wQPRD2Of',
//       quoteStatus: 'open',
//       dealId,
//       amountCents,
//       currency: typeof body?.currency === 'string' ? body.currency : 'usd',
//     })
//   }

//   try {
//     const result = await createDealPaymentLinkAndQuote({
//       userId,
//       runId: typeof body?.runId === 'string' ? body.runId : null,
//       dealId: typeof body?.dealId === 'string' ? body.dealId : null,
//       title: typeof body?.title === 'string' ? body.title : null,
//       amountCents,
//       currency: typeof body?.currency === 'string' ? body.currency : 'usd',
//       createQuote: Boolean(body?.createQuote),
//     })

//     return NextResponse.json(result)
//   } catch (err) {
//     console.error('[stripe/deal-link] error:', err)
//     return NextResponse.json(
//       { error: err instanceof Error ? err.message : 'Failed to create Stripe deal payment link' },
//       { status: 500 },
//     )
//   }
// }
