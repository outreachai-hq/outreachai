import { NextRequest, NextResponse } from 'next/server'
import * as Sentry from '@sentry/nextjs'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getStripe, isStripeConfigured } from '@/lib/billing'

// DELETE /api/settings/account
// Permanently deletes the authenticated user's account and all associated workspace/CRM/Booked data.
export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  if (body?.confirm !== 'DELETE') {
    return NextResponse.json(
      { error: 'Confirmation text "DELETE" is required to delete your account.' },
      { status: 400 },
    )
  }

  const userId = session.user.id
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      stripeSubscriptionId: true,
    },
  })

  if (!user) {
    return NextResponse.json({ error: 'Account not found' }, { status: 404 })
  }

  // Best-effort cancel any active Stripe metered subscription before deleting local records
  if (user.stripeSubscriptionId && isStripeConfigured()) {
    try {
      const stripe = getStripe()
      await stripe.subscriptions.cancel(user.stripeSubscriptionId)
    } catch (err) {
      Sentry.captureException(err)
    }
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Clear non-cascading child references in topological order before deleting User
      await tx.marketingCampaignSend.deleteMany({
        where: { campaign: { userId } },
      })
      await tx.marketingCampaign.deleteMany({
        where: { userId },
      })
      await tx.campaign.deleteMany({
        where: { userId },
      })
      await tx.dealActivity.deleteMany({
        where: { userId },
      })
      await tx.deal.deleteMany({
        where: { userId },
      })
      await tx.workspaceInvite.updateMany({
        where: { invitedById: userId },
        data: { invitedById: null },
      })
      await tx.workspaceInvite.deleteMany({
        where: { workspace: { ownerId: userId } },
      })
      await tx.workspaceMember.deleteMany({
        where: { workspace: { ownerId: userId } },
      })
      await tx.workspace.deleteMany({
        where: { ownerId: userId },
      })

      await tx.user.delete({
        where: { id: userId },
      })
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[settings/account] delete error:', err)
    Sentry.captureException(err)
    return NextResponse.json(
      { error: 'Failed to delete account. Please contact support if the problem persists.' },
      { status: 500 },
    )
  }
}
