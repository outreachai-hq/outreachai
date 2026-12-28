// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { prisma } from '../prisma'
import type { OutcomeType } from './stripe'

export { PRICE_CENTS, type OutcomeType } from './stripe'

type ChargeResult =
  | { ok: true; duplicate: true }
  | { ok: true; outcomeId: string; chargedCents: number; balanceAfterCents: number | null }
  | { ok: false; reason: 'insufficient' }

/**
 * Free version: records the outcome (so the agent's counts and unlocks keep working)
 * with a price of 0. The wallet is never read or changed.
 */
export async function chargeOutcome(
  userId: string,
  agentRunId: string,
  type: OutcomeType,
): Promise<ChargeResult> {
  try {
    const outcome = await prisma.outcome.create({
      data: {
        userId,
        agentRunId,
        type,
        amount: 0,
        amountCents: 0,
        status: 'charged',
        // Marked as already synced, so turning payments back on never bills free usage.
        stripeSyncedAt: new Date(),
      },
    })
    return { ok: true, outcomeId: outcome.id, chargedCents: 0, balanceAfterCents: null }
  } catch (err) {
    // Same outcome already recorded for this run.
    if ((err as { code?: string } | null)?.code === 'P2002') return { ok: true, duplicate: true }
    throw err
  }
}

/** Free version: marks the outcome as reversed (used by "Report No-Show"). No money moves. */
export async function refundOutcome(opts: { userId: string; outcomeId: string; reason?: string }) {
  const res = await prisma.outcome.updateMany({
    where: { id: opts.outcomeId, userId: opts.userId, status: 'charged' },
    data: { status: 'refunded' },
  })
  if (res.count === 0) {
    return { ok: false, reason: 'not_found_already_refunded_or_expired' } as const
  }
  return { ok: true, outcomeId: opts.outcomeId, refundCents: 0 } as const
}

// ===== ORIGINAL PAYMENT CODE =====
// import { prisma } from '../prisma'
// import {
//   METER_SPECS,
//   PRICE_CENTS,
//   type OutcomeType,
//   ensureCustomer,
//   getStripe,
//   getTierUnitCents,
//   grantPromotionalRefundCredits,
//   isStripeConfigured,
// } from './stripe'

// export { PRICE_CENTS, type OutcomeType }

// export const TOPUP_PACKS = [
//   { amountCents: 5000, label: '$50', title: 'Starter Pack ($50)' },
//   { amountCents: 10000, label: '$100', title: 'Growth Pack ($100)' },
//   { amountCents: 25000, label: '$250', title: 'Scale Pack ($250)' },
// ] as const

// export type TopUpPackCents = (typeof TOPUP_PACKS)[number]['amountCents']

// export function isValidTopupPack(cents: number): cents is TopUpPackCents {
//   return TOPUP_PACKS.some((p) => p.amountCents === cents)
// }

// function isUniqueConstraintError(err: unknown): boolean {
//   return (err as { code?: string } | null)?.code === 'P2002'
// }

// export const PAYMENT_FAILED_PAUSE_REASON = 'stripe_payment_failed'
// export const BILLING_ALERT_CAP_REASON = 'Stripe Billing Alert budget cap reached'

// /**
//  * Atomically checks balance, applies graduated volume tier pricing, debits integer cents,
//  * inserts Outcome, and appends CreditLedger inside a single DB transaction.
//  * Safe under concurrent ticks:
//  * - Conditional decrement prevents balance < 0
//  * - Unique `(agentRunId, type)` rolls back duplicate outcome charges via P2002
//  */
// export async function chargeOutcome(
//   userId: string,
//   agentRunId: string,
//   type: OutcomeType,
// ) {
//   try {
//     return await prisma.$transaction(async (tx) => {
//       // Idempotency must not depend on the balance: an outcome that is already
//       // charged is a duplicate even if the remaining balance is now below its price.
//       const existing = await tx.outcome.findUnique({
//         where: { agentRunId_type: { agentRunId, type } },
//         select: { id: true },
//       })
//       if (existing) {
//         return { ok: true, duplicate: true } as const
//       }

//       // Compute graduated volume tier unit price for the current UTC month when available.
//       let priorMonthlyCount = 0
//       if (typeof (tx.outcome as { count?: unknown }).count === 'function') {
//         const monthStart = new Date()
//         monthStart.setUTCDate(1)
//         monthStart.setUTCHours(0, 0, 0, 0)
//         priorMonthlyCount = await tx.outcome.count({
//           where: {
//             userId,
//             type,
//             status: 'charged',
//             createdAt: { gte: monthStart },
//           },
//         })
//       }

//       const cents = getTierUnitCents(type, priorMonthlyCount)

//       const debited = await tx.user.updateMany({
//         where: { id: userId, creditBalanceCents: { gte: cents } },
//         data: { creditBalanceCents: { decrement: cents } },
//       })
//       if (debited.count === 0) {
//         return { ok: false, reason: 'insufficient' } as const
//       }

//       const outcome = await tx.outcome.create({
//         data: {
//           userId,
//           agentRunId,
//           type,
//           amount: cents / 100,
//           amountCents: cents,
//           status: 'charged',
//         },
//       })

//       const { creditBalanceCents } = await tx.user.findUniqueOrThrow({
//         where: { id: userId },
//         select: { creditBalanceCents: true },
//       })

//       await tx.creditLedger.create({
//         data: {
//           userId,
//           amountCents: -cents,
//           kind: 'outcome',
//           description: `${METER_SPECS[type].displayName} (${agentRunId})`,
//           outcomeId: outcome.id,
//           balanceAfterCents: creditBalanceCents,
//         },
//       })

//       return {
//         ok: true,
//         outcomeId: outcome.id,
//         chargedCents: cents,
//         balanceAfterCents: creditBalanceCents,
//       } as const
//     })
//   } catch (err) {
//     if (isUniqueConstraintError(err)) {
//       return { ok: true, duplicate: true } as const
//     }
//     throw err
//   }
// }

// /**
//  * Unblocks agents paused due to exhausted credits or a failed Stripe invoice payment.
//  * User-paused agents (`pausedReason === 'Paused by user'`) remain untouched.
//  */
// async function resumeBillingBlockedAgents(
//   tx: { bookedAgent: { updateMany: typeof prisma.bookedAgent.updateMany } },
//   userId: string,
// ) {
//   await tx.bookedAgent.updateMany({
//     where: {
//       userId,
//       OR: [
//         { status: 'out_of_credits' },
//         { status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//       ],
//     },
//     data: { status: 'running', pausedReason: null },
//   })
// }

// /**
//  * Resumes agents paused by a failed Stripe payment once an invoice is paid in the Customer Portal
//  * (provided the user still has enough prepaid credits or a settled invoice).
//  */
// export async function resumeAgentsAfterPaymentRecovery(userId: string) {
//   const user = await prisma.user.findUnique({
//     where: { id: userId },
//     select: { creditBalanceCents: true },
//   })
//   if (!user) return { resumed: 0 }

//   // Always clear payment-failure lock; if credits are empty, transition cleanly to out_of_credits
//   // otherwise resume running immediately.
//   if (user.creditBalanceCents >= PRICE_CENTS.lead_researched) {
//     const res = await prisma.bookedAgent.updateMany({
//       where: {
//         userId,
//         OR: [
//           { status: 'out_of_credits' },
//           { status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//         ],
//       },
//       data: { status: 'running', pausedReason: null },
//     })
//     return { resumed: res.count }
//   }

//   await prisma.bookedAgent.updateMany({
//     where: { userId, status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//     data: { status: 'out_of_credits', pausedReason: 'Awaiting credit top-up' },
//   })
//   return { resumed: 0 }
// }

// /**
//  * Records a paid Stripe Checkout top-up in PostgreSQL atomically and resumes
//  * agents that were paused because of insufficient credits or failed payment.
//  * Idempotent on `stripeCheckoutSessionId`.
//  */
// export async function recordTopUpFromCheckout(opts: {
//   userId: string
//   sessionId: string
//   amountCents: number
//   creditGrantId?: string | null
//   presentmentCurrency?: string | null
//   presentmentAmountTotal?: number | null
// }) {
//   if (!Number.isInteger(opts.amountCents) || opts.amountCents <= 0) {
//     throw new Error('Top-up amountCents must be a positive integer')
//   }

//   const fxSuffix =
//     opts.presentmentCurrency &&
//     opts.presentmentCurrency.toLowerCase() !== 'usd' &&
//     typeof opts.presentmentAmountTotal === 'number'
//       ? ` [paid ${(opts.presentmentAmountTotal / 100).toFixed(2)} ${opts.presentmentCurrency.toUpperCase()} via Adaptive Pricing]`
//       : ''

//   try {
//     return await prisma.$transaction(async (tx) => {
//       const updatedUser = await tx.user.update({
//         where: { id: opts.userId },
//         data: {
//           creditBalanceCents: { increment: opts.amountCents },
//           lowBalanceWarnedAt: null,
//         },
//         select: { creditBalanceCents: true },
//       })

//       const ledger = await tx.creditLedger.create({
//         data: {
//           userId: opts.userId,
//           amountCents: opts.amountCents,
//           kind: 'topup',
//           description: `Credit top-up ($${(opts.amountCents / 100).toFixed(2)})${fxSuffix}`,
//           stripeCheckoutSessionId: opts.sessionId,
//           stripeCreditGrantId: opts.creditGrantId ?? null,
//           balanceAfterCents: updatedUser.creditBalanceCents,
//         },
//       })

//       await resumeBillingBlockedAgents(tx, opts.userId)

//       return {
//         ok: true,
//         duplicate: false,
//         ledgerId: ledger.id,
//         balanceAfterCents: updatedUser.creditBalanceCents,
//       } as const
//     })
//   } catch (err) {
//     if (isUniqueConstraintError(err)) {
//       return { ok: true, duplicate: true } as const
//     }
//     throw err
//   }
// }

// /**
//  * Records a Stripe Credit Grant issued directly via Customer Portal or Stripe Dashboard
//  * (not already linked to a Checkout session or outcome refund) and resumes paused agents.
//  * Idempotent on `stripeCreditGrantId`.
//  */
// export async function recordCreditGrantFromWebhook(opts: {
//   userId: string
//   creditGrantId: string
//   amountCents: number
//   name?: string | null
// }) {
//   if (!Number.isInteger(opts.amountCents) || opts.amountCents <= 0) {
//     return { ok: false, reason: 'invalid_amount' } as const
//   }

//   try {
//     return await prisma.$transaction(async (tx) => {
//       const existing = await tx.creditLedger.findFirst({
//         where: { stripeCreditGrantId: opts.creditGrantId },
//         select: { id: true },
//       })
//       if (existing) {
//         return { ok: true, duplicate: true } as const
//       }

//       const updatedUser = await tx.user.update({
//         where: { id: opts.userId },
//         data: {
//           creditBalanceCents: { increment: opts.amountCents },
//           lowBalanceWarnedAt: null,
//         },
//         select: { creditBalanceCents: true },
//       })

//       const ledger = await tx.creditLedger.create({
//         data: {
//           userId: opts.userId,
//           amountCents: opts.amountCents,
//           kind: 'topup',
//           description:
//             opts.name?.trim() ||
//             `Portal credit grant ($${(opts.amountCents / 100).toFixed(2)})`,
//           stripeCreditGrantId: opts.creditGrantId,
//           balanceAfterCents: updatedUser.creditBalanceCents,
//         },
//       })

//       await resumeBillingBlockedAgents(tx, opts.userId)

//       return {
//         ok: true,
//         duplicate: false,
//         ledgerId: ledger.id,
//         balanceAfterCents: updatedUser.creditBalanceCents,
//       } as const
//     })
//   } catch (err) {
//     if (isUniqueConstraintError(err)) {
//       return { ok: true, duplicate: true } as const
//     }
//     throw err
//   }
// }

// const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000

// /** Outcomes can only be refunded (self-serve or dispute) within this window. */
// export const REFUND_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

// /**
//  * Refunds an outcome idempotently in PostgreSQL first, then syncs the Stripe
//  * side outside the transaction:
//  * - Within 24h: cancels the meter event via MeterEventAdjustment
//  * - After 24h: issues a promotional CreditGrant for the refunded cents
//  */
// export async function refundOutcome(opts: {
//   userId: string
//   outcomeId: string
//   reason?: string
// }) {
//   const refunded = await prisma.$transaction(async (tx) => {
//     const claimed = await tx.outcome.updateMany({
//       where: {
//         id: opts.outcomeId,
//         userId: opts.userId,
//         status: 'charged',
//         createdAt: { gte: new Date(Date.now() - REFUND_WINDOW_MS) },
//       },
//       data: { status: 'refunded' },
//     })
//     if (claimed.count === 0) {
//       return null
//     }

//     const outcome = await tx.outcome.findUniqueOrThrow({
//       where: { id: opts.outcomeId },
//       select: {
//         id: true,
//         type: true,
//         amount: true,
//         amountCents: true,
//         createdAt: true,
//         stripeSyncedAt: true,
//       },
//     })

//     const refundCents =
//       outcome.amountCents > 0 ? outcome.amountCents : Math.round(outcome.amount * 100)

//     const updatedUser = await tx.user.update({
//       where: { id: opts.userId },
//       data: { creditBalanceCents: { increment: refundCents } },
//       select: { creditBalanceCents: true },
//     })

//     await tx.creditLedger.create({
//       data: {
//         userId: opts.userId,
//         amountCents: refundCents,
//         kind: 'refund',
//         description:
//           opts.reason?.trim() || `Refund for ${outcome.type} (${outcome.id})`,
//         balanceAfterCents: updatedUser.creditBalanceCents,
//       },
//     })

//     return {
//       outcomeId: outcome.id,
//       type: outcome.type as OutcomeType,
//       refundCents,
//       balanceAfterCents: updatedUser.creditBalanceCents,
//       createdAt: outcome.createdAt,
//       stripeSyncedAt: outcome.stripeSyncedAt,
//     }
//   })

//   if (!refunded) {
//     return { ok: false, reason: 'not_found_already_refunded_or_expired' } as const
//   }

//   let stripeAction: 'none' | 'meter_adjustment' | 'promotional_credit_grant' | 'stripe_error' = 'none'

//   if (refunded.stripeSyncedAt && isStripeConfigured()) {
//     try {
//       const ageMs = Date.now() - refunded.createdAt.getTime()
//       const spec = METER_SPECS[refunded.type]
//       if (ageMs < TWENTY_FOUR_HOURS_MS && spec) {
//         const stripe = getStripe()
//         await stripe.billing.meterEventAdjustments.create({
//           event_name: spec.eventName,
//           type: 'cancel',
//           cancel: { identifier: refunded.outcomeId },
//         })
//         stripeAction = 'meter_adjustment'
//       } else {
//         const customerId = await ensureCustomer(opts.userId)
//         await grantPromotionalRefundCredits({
//           customerId,
//           outcomeId: refunded.outcomeId,
//           amountCents: refunded.refundCents,
//         })
//         stripeAction = 'promotional_credit_grant'
//       }
//     } catch (err) {
//       console.error('[billing] Stripe refund sync error:', err)
//       stripeAction = 'stripe_error'
//     }
//   }

//   return {
//     ok: true,
//     outcomeId: refunded.outcomeId,
//     refundCents: refunded.refundCents,
//     balanceAfterCents: refunded.balanceAfterCents,
//     stripeAction,
//   } as const
// }
