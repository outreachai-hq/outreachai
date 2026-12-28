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
// import {
//   ensureCustomer,
//   ensurePortalConfiguration,
//   getStripe,
//   isStripeConfigured,
//   resolveSessionOrPublicDemoUserId,
// } from '@/lib/billing'

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => ({}))
//   const userId = await resolveSessionOrPublicDemoUserId(req, Boolean(body?.publicDemo))
//   if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

//   if (!isStripeConfigured()) {
//     return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 })
//   }

//   const returnToDemo = body?.returnPath === '/stripe-demo'
//   const returnToBillingPage = body?.returnPath === '/billing'
//   const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '')

//   try {
//     const stripe = getStripe()
//     const customerId = await ensureCustomer(userId)
//     const configuration = await ensurePortalConfiguration(stripe).catch(() => undefined)

//     const portalSession = await stripe.billingPortal.sessions.create({
//       customer: customerId,
//       ...(configuration ? { configuration } : {}),
//       ...(body?.flow === 'payment_method_update'
//         ? { flow_data: { type: 'payment_method_update' } }
//         : {}),
//       return_url: returnToDemo
//         ? `${appUrl}/stripe-demo`
//         : returnToBillingPage
//           ? `${appUrl}/billing`
//           : `${appUrl}/settings#billing`,
//     })

//     return NextResponse.json({ url: portalSession.url })
//   } catch (err) {
//     console.error('[stripe/portal] error:', err)
//     return NextResponse.json(
//       {
//         error:
//           'Enable Customer Portal once in Stripe Dashboard → Settings → Billing → Customer portal → Save.',
//       },
//       { status: 500 },
//     )
//   }
// }
