import { NextRequest, NextResponse } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { auth } from '@/lib/auth'
import {
  TOPUP_PACKS,
  ensureCustomer,
  ensureMeteredSubscription,
  getStripe,
  isStripeConfigured,
  isValidTopupPack,
} from '@/lib/billing'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!isStripeConfigured()) {
    return NextResponse.json(
      { error: 'Stripe is not configured yet — add STRIPE_SECRET_KEY (sk_test_...) in .env or Vercel.' },
      { status: 503 },
    )
  }

  const body = await req.json().catch(() => ({}))
  const packCents = Number(body?.packCents ?? 5000)
  if (!isValidTopupPack(packCents)) {
    return NextResponse.json(
      { error: 'packCents must be 5000 ($50), 10000 ($100), or 25000 ($250).' },
      { status: 400 },
    )
  }

  const returnToSettings = body?.returnPath === '/settings'
  const pack = TOPUP_PACKS.find((p) => p.amountCents === packCents)!
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '')

  try {
    const customerId = await ensureCustomer(session.user.id)
    // Best-effort metered subscription attach — never block 1-click Stripe Checkout if meters aren't seeded yet
    try {
      await ensureMeteredSubscription(session.user.id)
    } catch (meterErr) {
      console.warn('[stripe/checkout] non-fatal metered subscription init:', meterErr)
    }

    const successUrl = returnToSettings
      ? `${appUrl}/settings?billing=success&session_id={CHECKOUT_SESSION_ID}#billing`
      : `${appUrl}/billing?billing=success&session_id={CHECKOUT_SESSION_ID}`
    const cancelUrl = returnToSettings
      ? `${appUrl}/settings?billing=canceled#billing`
      : `${appUrl}/billing?billing=canceled`

    const stripe = getStripe()
    const checkoutSession = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer: customerId,
      line_items: [
        {
          price_data: {
            currency: 'usd',
            unit_amount: pack.amountCents,
            product_data: {
              name: `OutReachAI Credits — ${pack.title}`,
              description: 'Prepaid AI Sales & LinkedIn Outreach Credits ($0.05/lead, $2/reply, $25/booked meeting)',
            },
          },
          quantity: 1,
        },
      ],
      metadata: {
        userId: session.user.id,
        kind: 'booked_credit_topup',
        packCents: String(pack.amountCents),
      },
      success_url: successUrl,
      cancel_url: cancelUrl,
    })

    return NextResponse.json({ url: checkoutSession.url, sessionId: checkoutSession.id })
  } catch (err) {
    console.error('[stripe/checkout] error:', err)
    Sentry.captureException(err)
    return NextResponse.json(
      { error: 'Could not create Stripe checkout session. Verify your STRIPE_SECRET_KEY.' },
      { status: 500 },
    )
  }
}
