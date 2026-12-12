import { prisma } from '../prisma'
import {
  METER_SPECS,
  PRICE_CENTS,
  type OutcomeType,
  ensureCustomer,
  getStripe,
  grantPromotionalRefundCredits,
  isStripeConfigured,
} from './stripe'

export { PRICE_CENTS, type OutcomeType }

export const TOPUP_PACKS = [
  { amountCents: 5000, label: '$50', title: 'Starter Pack ($50)' },
  { amountCents: 10000, label: '$100', title: 'Growth Pack ($100)' },
  { amountCents: 25000, label: '$250', title: 'Scale Pack ($250)' },
] as const

export type TopUpPackCents = (typeof TOPUP_PACKS)[number]['amountCents']

export function isValidTopupPack(cents: number): cents is TopUpPackCents {
  return TOPUP_PACKS.some((p) => p.amountCents === cents)
}

function isUniqueConstraintError(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002'
}

/**
 * Atomically checks balance, debits integer cents, inserts Outcome, and appends
 * CreditLedger inside a single DB transaction. Safe under concurrent ticks:
 * - Conditional decrement prevents balance < 0
 * - Unique `(agentRunId, type)` rolls back duplicate outcome charges via P2002
 */
export async function chargeOutcome(
  userId: string,
  agentRunId: string,
  type: OutcomeType,
) {
  const cents = PRICE_CENTS[type]
  try {
    return await prisma.$transaction(async (tx) => {
      // Idempotency must not depend on the balance: an outcome that is already
      // charged is a duplicate even if the remaining balance is now below its price.
      const existing = await tx.outcome.findUnique({
        where: { agentRunId_type: { agentRunId, type } },
        select: { id: true },
      })
      if (existing) {
        return { ok: true, duplicate: true } as const
      }

      const debited = await tx.user.updateMany({
        where: { id: userId, creditBalanceCents: { gte: cents } },
        data: { creditBalanceCents: { decrement: cents } },
      })
      if (debited.count === 0) {
        return { ok: false, reason: 'insufficient' } as const
      }

      const outcome = await tx.outcome.create({
        data: {
          userId,
          agentRunId,
          type,
          amount: cents / 100,
          amountCents: cents,
          status: 'charged',
        },
      })

      const { creditBalanceCents } = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { creditBalanceCents: true },
      })

      await tx.creditLedger.create({
        data: {
          userId,
          amountCents: -cents,
          kind: 'outcome',
          description: `${METER_SPECS[type].displayName} (${agentRunId})`,
          outcomeId: outcome.id,
          balanceAfterCents: creditBalanceCents,
        },
      })

      return { ok: true, outcomeId: outcome.id, balanceAfterCents: creditBalanceCents } as const
    })
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { ok: true, duplicate: true } as const
    }
    throw err
  }
}

/**
 * Records a paid Stripe Checkout top-up in PostgreSQL atomically and resumes
 * agents that were paused because of insufficient credits.
 * Idempotent on `stripeCheckoutSessionId`.
 */
export async function recordTopUpFromCheckout(opts: {
  userId: string
  sessionId: string
  amountCents: number
  creditGrantId?: string | null
}) {
  if (!Number.isInteger(opts.amountCents) || opts.amountCents <= 0) {
    throw new Error('Top-up amountCents must be a positive integer')
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const updatedUser = await tx.user.update({
        where: { id: opts.userId },
        data: {
          creditBalanceCents: { increment: opts.amountCents },
          lowBalanceWarnedAt: null,
        },
        select: { creditBalanceCents: true },
      })

      const ledger = await tx.creditLedger.create({
        data: {
          userId: opts.userId,
          amountCents: opts.amountCents,
          kind: 'topup',
          description: `Credit top-up ($${(opts.amountCents / 100).toFixed(2)})`,
          stripeCheckoutSessionId: opts.sessionId,
          stripeCreditGrantId: opts.creditGrantId ?? null,
          balanceAfterCents: updatedUser.creditBalanceCents,
        },
      })

      // Unblock agents paused due to empty credits when customer tops up.
      await tx.bookedAgent.updateMany({
        where: { userId: opts.userId, status: 'out_of_credits' },
        data: { status: 'running' },
      })

      return {
        ok: true,
        duplicate: false,
        ledgerId: ledger.id,
        balanceAfterCents: updatedUser.creditBalanceCents,
      } as const
    })
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return { ok: true, duplicate: true } as const
    }
    throw err
  }
}

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000

/** Outcomes can only be refunded (self-serve or dispute) within this window. */
export const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Refunds an outcome idempotently in PostgreSQL first, then syncs the Stripe
 * side outside the transaction:
 * - Within 24h: cancels the meter event via MeterEventAdjustment
 * - After 24h: issues a promotional CreditGrant for the refunded cents
 */
export async function refundOutcome(opts: {
  userId: string
  outcomeId: string
  reason?: string
}) {
  const refunded = await prisma.$transaction(async (tx) => {
    // Claim + window check in one atomic statement: a charged outcome older
    // than REFUND_WINDOW_MS is simply not claimable.
    const claimed = await tx.outcome.updateMany({
      where: {
        id: opts.outcomeId,
        userId: opts.userId,
        status: 'charged',
        createdAt: { gte: new Date(Date.now() - REFUND_WINDOW_MS) },
      },
      data: { status: 'refunded' },
    })
    if (claimed.count === 0) {
      return null
    }

    const outcome = await tx.outcome.findUniqueOrThrow({
      where: { id: opts.outcomeId },
      select: {
        id: true,
        type: true,
        amount: true,
        amountCents: true,
        createdAt: true,
        stripeSyncedAt: true,
      },
    })

    const refundCents =
      outcome.amountCents > 0 ? outcome.amountCents : Math.round(outcome.amount * 100)

    const updatedUser = await tx.user.update({
      where: { id: opts.userId },
      data: { creditBalanceCents: { increment: refundCents } },
      select: { creditBalanceCents: true },
    })

    await tx.creditLedger.create({
      data: {
        userId: opts.userId,
        amountCents: refundCents,
        kind: 'refund',
        description:
          opts.reason?.trim() || `Refund for ${outcome.type} (${outcome.id})`,
        balanceAfterCents: updatedUser.creditBalanceCents,
      },
    })

    return {
      outcomeId: outcome.id,
      type: outcome.type as OutcomeType,
      refundCents,
      balanceAfterCents: updatedUser.creditBalanceCents,
      createdAt: outcome.createdAt,
      stripeSyncedAt: outcome.stripeSyncedAt,
    }
  })

  if (!refunded) {
    return { ok: false, reason: 'not_found_already_refunded_or_expired' } as const
  }

  let stripeAction: 'none' | 'meter_adjustment' | 'promotional_credit_grant' | 'stripe_error' = 'none'

  if (refunded.stripeSyncedAt && isStripeConfigured()) {
    try {
      const ageMs = Date.now() - refunded.createdAt.getTime()
      const spec = METER_SPECS[refunded.type]
      if (ageMs < TWENTY_FOUR_HOURS_MS && spec) {
        const stripe = getStripe()
        await stripe.billing.meterEventAdjustments.create({
          event_name: spec.eventName,
          type: 'cancel',
          cancel: { identifier: refunded.outcomeId },
        })
        stripeAction = 'meter_adjustment'
      } else {
        const customerId = await ensureCustomer(opts.userId)
        await grantPromotionalRefundCredits({
          customerId,
          outcomeId: refunded.outcomeId,
          amountCents: refunded.refundCents,
        })
        stripeAction = 'promotional_credit_grant'
      }
    } catch (err) {
      console.error('[billing] Stripe refund sync error:', err)
      stripeAction = 'stripe_error'
    }
  }

  return {
    ok: true,
    outcomeId: refunded.outcomeId,
    refundCents: refunded.refundCents,
    balanceAfterCents: refunded.balanceAfterCents,
    stripeAction,
  } as const
}
