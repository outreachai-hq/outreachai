import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  BOOKED_ENTITLEMENTS,
  METER_SPECS,
  getStripePublishableKey,
  isStripeConfigured,
  isStripeTestMode,
} from '@/lib/billing'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const [user, ledger, outcomes] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: {
        plan: true,
        activeEntitlements: true,
        creditBalanceCents: true,
        lowBalanceWarnedAt: true,
        bookedEnabled: true,
        stripeCustomerId: true,
        stripeSubscriptionId: true,
        stripeProSubscriptionId: true,
      },
    }),
    prisma.creditLedger.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true,
        amountCents: true,
        kind: true,
        description: true,
        balanceAfterCents: true,
        stripeCheckoutSessionId: true,
        stripeCreditGrantId: true,
        createdAt: true,
      },
    }),
    prisma.outcome.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: {
        id: true,
        type: true,
        amountCents: true,
        status: true,
        stripeSyncedAt: true,
        createdAt: true,
      },
    }),
  ])

  return NextResponse.json({
    plan: user?.plan ?? 'free',
    activeEntitlements: user?.activeEntitlements ?? [],
    availableEntitlements: Object.values(BOOKED_ENTITLEMENTS),
    tierSchedule: METER_SPECS,
    creditBalanceCents: user?.creditBalanceCents ?? 0,
    lowBalanceWarnedAt: user?.lowBalanceWarnedAt ?? null,
    bookedEnabled: user?.bookedEnabled ?? false,
    hasStripeCustomer: Boolean(user?.stripeCustomerId),
    hasMeteredSubscription: Boolean(user?.stripeSubscriptionId),
    hasProSubscription: Boolean(user?.stripeProSubscriptionId),
    stripeConfigured: isStripeConfigured(),
    stripeTestMode: isStripeTestMode(),
    stripePublishableKey: getStripePublishableKey(),
    ledger,
    outcomes,
  })
}
