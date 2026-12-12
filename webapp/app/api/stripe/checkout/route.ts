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
      { error: 'Stripe is not configured yet (set STRIPE_SECRET_KEY).' },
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

  const rawReturnPath = typeof body?.returnPath === 'string' ? body.returnPath.trim() : ''
  const safeReturnPath =
    rawReturnPath.startsWith('/') && !rawReturnPath.startsWith('//')
      ? rawReturnPath
      : '/settings#billing'
  const [pathOnly, hashPart] = safeReturnPath.split('#')
  const sep = pathOnly.includes('?') ? '&' : '?'
  const hashSuffix = hashPart ? `#${hashPart}` : ''

  const pack = TOPUP_PACKS.find((p) => p.amountCents === packCents)!
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin

  try {
    const customerId = await ensureCustomer(session.user.id)
    await ensureMeteredSubscription(session.user.id)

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
              name: `Booked Agent Credits — ${pack.label}`,
              description: 'Prepaid outcome credits ($0.05/lead, $2/positive reply, $25/verified meeting)',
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
      success_url: `${appUrl}${pathOnly}${sep}billing=success${hashSuffix}`,
      cancel_url: `${appUrl}${pathOnly}${sep}billing=canceled${hashSuffix}`,
    })

    return NextResponse.json({ url: checkoutSession.url, sessionId: checkoutSession.id })
  } catch (err) {
    console.error('[stripe/checkout] error:', err)
    Sentry.captureException(err)
    return NextResponse.json(
      { error: 'Could not create Stripe checkout session. Check Stripe keys and catalog setup.' },
      { status: 500 },
    )
  }
}
