import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { getLiveStripeControlPlaneInspector } from '@/lib/billing'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const snapshot = await getLiveStripeControlPlaneInspector(session.user.id)
    return NextResponse.json(snapshot)
  } catch (err) {
    console.error('[stripe/preview] error:', err)
    return NextResponse.json(
      { error: 'Could not load live Stripe preview' },
      { status: 500 },
    )
  }
}
