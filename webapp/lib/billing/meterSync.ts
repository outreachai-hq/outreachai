// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
// Nothing is reported to Stripe, so nobody is billed for usage.
export async function syncPendingMeterEvents(opts?: { limit?: number }) {
  void opts
  return { skipped: true, synced: 0, expired: 0, errors: 0, backlogOver1h: 0 }
}

export async function reconcileAllBalances() {
  return {
    usersChecked: 0,
    mismatches: [] as Array<{ userId: string; userBalanceCents: number; ledgerSumCents: number }>,
  }
}

// ===== ORIGINAL PAYMENT CODE =====
// import * as Sentry from '@sentry/nextjs'
// import { prisma } from '../prisma'
// import {
//   METER_SPECS,
//   type OutcomeType,
//   ensureCustomer,
//   ensureMeteredSubscription,
//   getStripe,
//   isStripeConfigured,
// } from './stripe'

// const ONE_HOUR_MS = 60 * 60 * 1000
// const THIRTY_FIVE_DAYS_MS = 35 * 24 * 60 * 60 * 1000

// /**
//  * Outbox worker: pushes un-synced Outcome rows to Stripe Billing Meters.
//  * Uses `outcome.id` as the meter event `identifier` so retries never double-bill.
//  */
// export async function syncPendingMeterEvents(opts?: { limit?: number }) {
//   if (!isStripeConfigured()) {
//     return { skipped: true, synced: 0, expired: 0, errors: 0, backlogOver1h: 0 }
//   }

//   const limit = Math.min(200, Math.max(1, opts?.limit ?? 50))
//   const pending = await prisma.outcome.findMany({
//     where: {
//       status: 'charged',
//       stripeSyncedAt: null,
//     },
//     orderBy: { createdAt: 'asc' },
//     take: limit,
//     select: {
//       id: true,
//       userId: true,
//       type: true,
//       createdAt: true,
//     },
//   })

//   if (pending.length === 0) {
//     return { skipped: false, synced: 0, expired: 0, errors: 0, backlogOver1h: 0 }
//   }

//   const now = Date.now()
//   const backlogOver1h = pending.filter(
//     (o) => now - o.createdAt.getTime() > ONE_HOUR_MS,
//   ).length
//   if (backlogOver1h > 0) {
//     const msg = `[billing/meterSync] ${backlogOver1h} outcome(s) waiting > 1h for Stripe meter sync`
//     console.warn(msg)
//     Sentry.captureMessage(msg, 'warning')
//   }

//   const stripe = getStripe()
//   const customerCache = new Map<string, string>()

//   let synced = 0
//   let expired = 0
//   let errors = 0

//   for (const outcome of pending) {
//     const ageMs = now - outcome.createdAt.getTime()
//     if (ageMs >= THIRTY_FIVE_DAYS_MS) {
//       // Stripe refuses meter events older than 35 days; mark failed/alert rather
//       // than blocking newer outcomes forever.
//       const alertMsg = `[billing/meterSync] Outcome ${outcome.id} exceeded 35-day Stripe meter window`
//       console.error(alertMsg)
//       Sentry.captureMessage(alertMsg, 'error')
//       expired++
//       continue
//     }

//     const spec = METER_SPECS[outcome.type as OutcomeType]
//     if (!spec) {
//       errors++
//       continue
//     }

//     try {
//       let customerId = customerCache.get(outcome.userId)
//       if (!customerId) {
//         customerId = await ensureCustomer(outcome.userId)
//         await ensureMeteredSubscription(outcome.userId)
//         customerCache.set(outcome.userId, customerId)
//       }

//       const event = await stripe.billing.meterEvents.create({
//         event_name: spec.eventName,
//         payload: {
//           stripe_customer_id: customerId,
//           value: '1',
//         },
//         identifier: outcome.id,
//         timestamp: Math.floor(outcome.createdAt.getTime() / 1000),
//       })

//       await prisma.outcome.update({
//         where: { id: outcome.id },
//         data: {
//           stripeSyncedAt: new Date(),
//           stripeMeterEventId: event.identifier,
//         },
//       })
//       synced++
//     } catch (err) {
//       console.error(`[billing/meterSync] Failed outcome ${outcome.id}:`, err)
//       Sentry.captureException(err)
//       errors++
//     }
//   }

//   return { skipped: false, synced, expired, errors, backlogOver1h }
// }

// /**
//  * Verifies every user's cached `User.creditBalanceCents` equals `SUM(CreditLedger.amountCents)`.
//  * Surfaces any drift cleanly instead of silently ignoring accounting bugs.
//  */
// export async function reconcileAllBalances() {
//   const [users, sums] = await Promise.all([
//     prisma.user.findMany({
//       where: {
//         OR: [
//           { creditBalanceCents: { not: 0 } },
//           { creditLedgerEntries: { some: {} } },
//         ],
//       },
//       select: { id: true, email: true, creditBalanceCents: true },
//     }),
//     prisma.creditLedger.groupBy({
//       by: ['userId'],
//       _sum: { amountCents: true },
//     }),
//   ])

//   const ledgerSumByUser = new Map(
//     sums.map((s) => [s.userId, s._sum.amountCents ?? 0]),
//   )

//   const mismatches: Array<{
//     userId: string
//     userBalanceCents: number
//     ledgerSumCents: number
//   }> = []

//   for (const u of users) {
//     const expected = ledgerSumByUser.get(u.id) ?? 0
//     if (u.creditBalanceCents !== expected) {
//       mismatches.push({
//         userId: u.id,
//         userBalanceCents: u.creditBalanceCents,
//         ledgerSumCents: expected,
//       })
//     }
//   }

//   if (mismatches.length > 0) {
//     const msg = `[billing/reconcile] Found ${mismatches.length} balance mismatch(es)`
//     console.error(msg, mismatches)
//     Sentry.captureMessage(msg, 'error')
//   }

//   return { usersChecked: users.length, mismatches }
// }

// /**
//  * High-throughput Stripe v2 Meter Event Session (`POST /v2/billing/meter_event_session`):
//  * Mints a short-lived authentication token capable of streaming thousands of agent outcome
//  * meter events per second without per-event API key contention.
//  */
// export async function createV2MeterEventStreamSession() {
//   const stripe = getStripe()
//   if (!stripe.v2?.billing?.meterEventSession) {
//     throw new Error('Stripe v2 billing.meterEventSession is unavailable in current SDK')
//   }
//   const session = await stripe.v2.billing.meterEventSession.create()
//   return {
//     id: session.id,
//     authenticationToken: session.authentication_token,
//     expiresAt: session.expires_at,
//   }
// }
