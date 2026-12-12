import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getStripe, isStripeConfigured } from '@/lib/billing'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, name: true, email: true, workspaceId: true, plan: true },
  })

  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json(user)
}

export async function DELETE() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const userId = session.user.id

  // Stop the agent first so no in-flight tick sends mail for a disappearing account.
  await prisma.bookedAgent.updateMany({ where: { userId }, data: { status: 'paused' } }).catch(() => {})

  // Best-effort: cancel the metered Stripe subscription so it doesn't outlive the account.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { stripeSubscriptionId: true },
  })
  if (user?.stripeSubscriptionId && isStripeConfigured()) {
    await getStripe()
      .subscriptions.cancel(user.stripeSubscriptionId)
      .catch((err: unknown) => console.error('[settings/profile] Stripe cancel failed:', err))
  }

  await prisma.user.delete({ where: { id: userId } })

  return NextResponse.json({ ok: true, deleted: true })
}
