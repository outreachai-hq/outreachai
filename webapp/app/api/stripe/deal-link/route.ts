import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { checkRateLimit } from '@/lib/rateLimit'
import { createDealPaymentLinkAndQuote, isStripeConfigured } from '@/lib/billing'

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

  const rl = checkRateLimit(`deallink:${session.user.id}`, 15, 60_000)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many requests.' }, { status: 429 })
  }

  const body = await req.json().catch(() => ({}))
  const amountCents = Number(body?.amountCents ?? 250000) // default $2,500 B2B contract
  if (!Number.isInteger(amountCents) || amountCents < 100) {
    return NextResponse.json(
      { error: 'amountCents must be an integer >= 100 ($1.00)' },
      { status: 400 },
    )
  }

  try {
    const result = await createDealPaymentLinkAndQuote({
      userId: session.user.id,
      runId: typeof body?.runId === 'string' ? body.runId : null,
      dealId: typeof body?.dealId === 'string' ? body.dealId : null,
      title: typeof body?.title === 'string' ? body.title : null,
      amountCents,
      currency: typeof body?.currency === 'string' ? body.currency : 'usd',
      createQuote: Boolean(body?.createQuote),
    })

    return NextResponse.json(result)
  } catch (err) {
    console.error('[stripe/deal-link] error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to create Stripe deal payment link' },
      { status: 500 },
    )
  }
}
