import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureCustomer, getStripe, isStripeConfigured } from '@/lib/billing'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!isStripeConfigured()) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 })
  }

  const body = await req.json().catch(() => ({}))
  const returnToSettings = body?.returnPath === '/settings'
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/$/, '')

  try {
    const stripe = getStripe()
    const customerId = await ensureCustomer(session.user.id)
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnToSettings ? `${appUrl}/settings#billing` : `${appUrl}/billing`,
    })
    return NextResponse.json({ url: portalSession.url })
  } catch (err) {
    console.error('[stripe/portal] error:', err)
    return NextResponse.json(
      {
        error:
          'Enable Customer Portal once in Stripe Dashboard → Settings → Billing → Customer portal → Save.',
      },
      { status: 500 },
    )
  }
}
