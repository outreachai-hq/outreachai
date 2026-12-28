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
// import { auth } from '@/lib/auth'
// import { prisma } from '@/lib/prisma'
// import {
//   ensureCustomer,
//   ensureMeteredSubscription,
//   getStripe,
//   grantTopUpCredits,
//   isStripeConfigured,
//   isValidTopupPack,
//   recordTopUpFromCheckout,
//   syncCustomerEntitlementsFromStripe,
// } from '@/lib/billing'

// function planForPackCents(cents: number): string {
//   if (cents >= 25000) return 'scale'
//   if (cents >= 10000) return 'growth'
//   return 'pro'
// }

// /**
//  * POST /api/stripe/verify-session
//  * Verifies a completed Stripe Checkout session immediately on redirect back (`?session_id=cs_...`)
//  * so credits, Entitlements & plan appear in <0.5s during live demos even before/without Stripe Webhooks!
//  * 100% idempotent with `/api/stripe/webhook` via unique `stripeCheckoutSessionId`.
//  */
// export async function POST(req: NextRequest) {
//   const session = await auth()
//   if (!session?.user?.id) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   if (!isStripeConfigured()) {
//     return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 })
//   }

//   const body = await req.json().catch(() => ({}))
//   const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : ''
//   if (!sessionId || !sessionId.startsWith('cs_')) {
//     return NextResponse.json({ error: 'Valid Stripe sessionId is required' }, { status: 400 })
//   }

//   try {
//     const stripe = getStripe()
//     const checkoutSession = await stripe.checkout.sessions.retrieve(sessionId)

//     const ownerUserId = checkoutSession.metadata?.userId
//     if (ownerUserId && ownerUserId !== session.user.id) {
//       return NextResponse.json({ error: 'Session belongs to another user' }, { status: 403 })
//     }

//     const customerId =
//       typeof checkoutSession.customer === 'string'
//         ? checkoutSession.customer
//         : checkoutSession.customer?.id ?? (await ensureCustomer(session.user.id))

//     if (checkoutSession.metadata?.kind === 'booked_pro_subscription') {
//       if (checkoutSession.payment_status !== 'paid' && checkoutSession.status !== 'complete') {
//         return NextResponse.json(
//           { verified: false, paymentStatus: checkoutSession.payment_status },
//           { status: 200 },
//         )
//       }
//       const subId =
//         typeof checkoutSession.subscription === 'string'
//           ? checkoutSession.subscription
//           : checkoutSession.subscription?.id ?? null

//       await prisma.user
//         .update({
//           where: { id: session.user.id },
//           data: {
//             plan: 'pro',
//             bookedEnabled: true,
//             ...(subId ? { stripeProSubscriptionId: subId } : {}),
//           },
//         })
//         .catch(() => {})

//       const activeEntitlements = await syncCustomerEntitlementsFromStripe(
//         session.user.id,
//         customerId,
//       ).catch(() => [])

//       return NextResponse.json({
//         verified: true,
//         kind: 'booked_pro_subscription',
//         plan: 'pro',
//         activeEntitlements,
//       })
//     }

//     if (checkoutSession.payment_status !== 'paid') {
//       return NextResponse.json(
//         { verified: false, paymentStatus: checkoutSession.payment_status },
//         { status: 200 },
//       )
//     }

//     // Canonical USD credit amount comes from validated `packCents` when Adaptive Pricing converts currency
//     const metaPackCents = Number(checkoutSession.metadata?.packCents || 0)
//     const sessionIsUsd =
//       !checkoutSession.currency || checkoutSession.currency.toLowerCase() === 'usd'
//     const amountCents = isValidTopupPack(metaPackCents)
//       ? metaPackCents
//       : sessionIsUsd &&
//           typeof checkoutSession.amount_total === 'number' &&
//           checkoutSession.amount_total > 0
//         ? checkoutSession.amount_total
//         : metaPackCents

//     if (!Number.isInteger(amountCents) || amountCents <= 0) {
//       return NextResponse.json({ error: 'Invalid session amount' }, { status: 400 })
//     }

//     let creditGrantId: string | null = null
//     try {
//       await ensureMeteredSubscription(session.user.id).catch(() => null)
//       const grant = await grantTopUpCredits({
//         customerId,
//         sessionId: checkoutSession.id,
//         amountCents,
//         userId: session.user.id,
//       })
//       creditGrantId = grant?.id ?? null
//     } catch {
//       // Non-fatal if Stripe Billing Meter credit grants are not enabled on the test account
//     }

//     const topup = await recordTopUpFromCheckout({
//       userId: session.user.id,
//       sessionId: checkoutSession.id,
//       amountCents,
//       creditGrantId,
//       presentmentCurrency: checkoutSession.currency,
//       presentmentAmountTotal: checkoutSession.amount_total,
//     })

//     const nextPlan = planForPackCents(amountCents)
//     await prisma.user
//       .update({
//         where: { id: session.user.id },
//         data: { plan: nextPlan, bookedEnabled: true },
//       })
//       .catch(() => {})

//     return NextResponse.json({
//       verified: true,
//       duplicate: topup.duplicate,
//       amountCents,
//       plan: nextPlan,
//     })
//   } catch (err) {
//     console.error('[stripe/verify-session] error:', err)
//     return NextResponse.json(
//       { error: err instanceof Error ? err.message : 'Failed to verify Stripe session' },
//       { status: 500 },
//     )
//   }
// }
