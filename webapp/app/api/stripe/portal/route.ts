import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureCustomer, getStripe, isStripeConfigured } from '@/lib/billing'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!isStripeConfigured()) {
    return NextResponse.json({ error: 'Stripe not configured' }, { status: 503 })
  }

  const stripe = getStripe()
  const customerId = await ensureCustomer(session.user.id)
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin

  const portalSession = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${appUrl}/settings#billing`,
  })

  return NextResponse.json({ url: portalSession.url })
}
