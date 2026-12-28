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
// import * as Sentry from '@sentry/nextjs'
// import {
//   TOPUP_PACKS,
//   ensureCustomer,
//   getStripe,
//   isAutomaticTaxActive,
//   isStripeConfigured,
//   isValidTopupPack,
//   resolveProPriceId,
//   resolveSessionOrPublicDemoUserId,
// } from '@/lib/billing'

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => ({}))
//   const userId = await resolveSessionOrPublicDemoUserId(req, Boolean(body?.publicDemo))
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   if (!isStripeConfigured()) {
//     return NextResponse.json(
//       { error: 'Stripe is not configured yet — add STRIPE_SECRET_KEY (sk_test_...) in .env or Vercel.' },
//       { status: 503 },
//     )
//   }

//   const kind =
//     body?.kind === 'pro_subscription' || body?.mode === 'subscription'
//       ? 'pro_subscription'
//       : 'booked_credit_topup'
//   const embedded = Boolean(body?.embedded)
//   const returnToDemo = body?.returnPath === '/stripe-demo'
//   const returnToBillingPage = body?.returnPath === '/billing'
//   const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '')

//   if (kind === 'booked_credit_topup') {
//     const packCents = Number(body?.packCents ?? body?.amountCents ?? 5000)
//     if (!isValidTopupPack(packCents)) {
//       return NextResponse.json(
//         { error: 'packCents must be 5000 ($50), 10000 ($100), or 25000 ($250).' },
//         { status: 400 },
//       )
//     }

//     const pack = TOPUP_PACKS.find((p) => p.amountCents === packCents)!
//     const successUrl = returnToDemo
//       ? `${appUrl}/stripe-demo?billing=success&session_id={CHECKOUT_SESSION_ID}`
//       : returnToBillingPage
//         ? `${appUrl}/billing?billing=success&session_id={CHECKOUT_SESSION_ID}`
//         : `${appUrl}/settings?billing=success&session_id={CHECKOUT_SESSION_ID}#billing`
//     const cancelUrl = returnToDemo
//       ? `${appUrl}/stripe-demo?billing=canceled`
//       : returnToBillingPage
//         ? `${appUrl}/billing?billing=canceled`
//         : `${appUrl}/settings?billing=canceled#billing`

//     try {
//       const stripe = getStripe()
//       const customerId = await ensureCustomer(userId)
//       const taxActive = await isAutomaticTaxActive(stripe)

//       const checkoutSession = await stripe.checkout.sessions.create({
//         mode: 'payment',
//         customer: customerId,
//         adaptive_pricing: { enabled: true },
//         tax_id_collection: { enabled: true },
//         billing_address_collection: 'required',
//         customer_update: { address: 'auto', name: 'auto' },
//         ...(taxActive ? { automatic_tax: { enabled: true } } : {}),
//         line_items: [
//           {
//             price_data: {
//               currency: 'usd',
//               unit_amount: pack.amountCents,
//               tax_behavior: 'exclusive',
//               product_data: {
//                 name: `OutReachAI Credits — ${pack.title}`,
//                 description:
//                   'Prepaid AI Sales & LinkedIn Outreach Credits (tiered: $0.05/lead, $2/reply, $25/verified meeting)',
//               },
//             },
//             quantity: 1,
//           },
//         ],
//         metadata: {
//           userId,
//           kind: 'booked_credit_topup',
//           packCents: String(pack.amountCents),
//         },
//         ...(embedded
//           ? { ui_mode: 'embedded_page' as const, return_url: successUrl }
//           : { success_url: successUrl, cancel_url: cancelUrl }),
//       })

//       return NextResponse.json({
//         url: checkoutSession.url,
//         clientSecret: checkoutSession.client_secret,
//         sessionId: checkoutSession.id,
//       })
//     } catch (err) {
//       console.error('[stripe/checkout] topup error:', err)
//       Sentry.captureException(err)
//       return NextResponse.json(
//         { error: 'Could not create Stripe checkout session. Verify your STRIPE_SECRET_KEY.' },
//         { status: 500 },
//       )
//     }
//   }

//   // Booked Pro subscription checkout (unlocks Stripe Entitlements + multi-currency pricing)
//   try {
//     const stripe = getStripe()
//     const customerId = await ensureCustomer(userId)
//     const proPriceId = await resolveProPriceId(stripe)
//     if (!proPriceId) {
//       return NextResponse.json(
//         { error: 'Booked Pro price is not provisioned yet. Run npm run stripe:setup first.' },
//         { status: 503 },
//       )
//     }

//     const taxActive = await isAutomaticTaxActive(stripe)
//     const preferredCurrency =
//       typeof body?.currency === 'string' &&
//       ['usd', 'eur', 'gbp', 'sgd', 'inr'].includes(body.currency.toLowerCase())
//         ? body.currency.toLowerCase()
//         : undefined

//     const successUrl = returnToDemo
//       ? `${appUrl}/stripe-demo?billing=pro_activated&session_id={CHECKOUT_SESSION_ID}`
//       : returnToBillingPage
//         ? `${appUrl}/billing?billing=pro_activated&session_id={CHECKOUT_SESSION_ID}`
//         : `${appUrl}/settings?billing=pro_activated&session_id={CHECKOUT_SESSION_ID}#billing`
//     const cancelUrl = returnToDemo
//       ? `${appUrl}/stripe-demo?billing=canceled`
//       : returnToBillingPage
//         ? `${appUrl}/billing?billing=canceled`
//         : `${appUrl}/settings?billing=canceled#billing`

//     const baseSessionParams = {
//       mode: 'subscription' as const,
//       tax_id_collection: { enabled: true },
//       billing_address_collection: 'required' as const,
//       customer_update: { address: 'auto' as const, name: 'auto' as const },
//       ...(taxActive ? { automatic_tax: { enabled: true } } : {}),
//       line_items: [{ price: proPriceId, quantity: 1 }],
//       metadata: {
//         userId,
//         kind: 'booked_pro_subscription',
//       },
//       ...(embedded
//         ? { ui_mode: 'embedded_page' as const, return_url: successUrl }
//         : { success_url: successUrl, cancel_url: cancelUrl }),
//     }

//     let checkoutSession
//     try {
//       checkoutSession = await stripe.checkout.sessions.create({
//         ...baseSessionParams,
//         customer: customerId,
//         ...(preferredCurrency ? { currency: preferredCurrency } : {}),
//       })
//     } catch (currencyErr) {
//       // Stripe forbids combining non-USD subscription currency on a customer that already
//       // holds a USD metered outcome subscription: create a regional billing profile so the
//       // Embedded Checkout still renders native EUR/GBP/SGD/INR pricing cleanly, or fall back to USD.
//       if (preferredCurrency && preferredCurrency !== 'usd') {
//         try {
//           const regionalCustomer = await stripe.customers.create({
//             metadata: {
//               userId,
//               primaryCustomerId: customerId,
//               regionalCurrency: preferredCurrency,
//             },
//           })
//           checkoutSession = await stripe.checkout.sessions.create({
//             ...baseSessionParams,
//             customer: regionalCustomer.id,
//             currency: preferredCurrency,
//           })
//         } catch {
//           checkoutSession = await stripe.checkout.sessions.create({
//             ...baseSessionParams,
//             customer: customerId,
//           })
//         }
//       } else {
//         throw currencyErr
//       }
//     }

//     return NextResponse.json({
//       url: checkoutSession.url,
//       clientSecret: checkoutSession.client_secret,
//       sessionId: checkoutSession.id,
//     })
//   } catch (err) {
//     console.error('[stripe/checkout] pro subscription error:', err)
//     Sentry.captureException(err)
//     return NextResponse.json(
//       { error: 'Could not create Booked Pro subscription session.' },
//       { status: 500 },
//     )
//   }
// }
