// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { NextResponse } from 'next/server'

// 200, so Stripe does not keep retrying. Nothing is processed or saved.
export async function POST() {
  console.warn('[stripe/webhook] Ignored an event: payments are turned off')
  return NextResponse.json({ received: true, paymentsOff: true })
}

// ===== ORIGINAL PAYMENT CODE =====
// import { NextRequest, NextResponse } from 'next/server'
// import type Stripe from 'stripe'
// import * as Sentry from '@sentry/nextjs'
// import { prisma } from '@/lib/prisma'
// import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
// import {
//   BILLING_ALERT_CAP_REASON,
//   PAYMENT_FAILED_PAUSE_REASON,
//   ensureCustomer,
//   ensureMeteredSubscription,
//   getStripe,
//   grantTopUpCredits,
//   isStripeConfigured,
//   isValidTopupPack,
//   markDealWonFromStripePayment,
//   recordCreditGrantFromWebhook,
//   recordTopUpFromCheckout,
//   resumeAgentsAfterPaymentRecovery,
//   syncCustomerEntitlementsFromStripe,
//   triggerAutoRechargeIfConfigured,
// } from '@/lib/billing'

// function extractCustomerId(
//   customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined,
// ): string | null {
//   if (!customer) return null
//   return typeof customer === 'string' ? customer : customer.id
// }

// async function findUserByStripeCustomer(customerId: string) {
//   return prisma.user.findFirst({
//     where: { stripeCustomerId: customerId },
//     select: {
//       id: true,
//       stripeSubscriptionId: true,
//       stripeProSubscriptionId: true,
//     },
//   })
// }

// async function pauseUserAgents(userId: string, reason: string) {
//   await prisma.bookedAgent.updateMany({
//     where: { userId, status: { in: ['running', 'idle'] } },
//     data: { status: 'paused', pausedReason: reason },
//   })
// }

// export async function POST(req: NextRequest) {
//   const webhookSecret = cleanEnvSecret(process.env.STRIPE_WEBHOOK_SECRET)
//   if (!isStripeConfigured() || !webhookSecret) {
//     return NextResponse.json({ error: 'Stripe webhook is not configured' }, { status: 503 })
//   }

//   const sig = req.headers.get('stripe-signature')
//   if (!sig) {
//     return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 })
//   }

//   const rawBody = await req.text()
//   const stripe = getStripe()

//   let event: Stripe.Event
//   try {
//     event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret)
//   } catch (err) {
//     const msg = err instanceof Error ? err.message : 'Invalid signature'
//     return NextResponse.json(
//       { error: `Webhook signature verification failed: ${msg}` },
//       { status: 400 },
//     )
//   }

//   // Deduplicate webhook deliveries via StripeEvent primary key.
//   try {
//     await prisma.stripeEvent.create({
//       data: { id: event.id, type: event.type },
//     })
//   } catch (err) {
//     if ((err as { code?: string })?.code === 'P2002') {
//       return NextResponse.json({ received: true, duplicate: true })
//     }
//     throw err
//   }

//   try {
//     switch (event.type) {
//       case 'checkout.session.completed': {
//         const session = event.data.object as Stripe.Checkout.Session
//         const meta = session.metadata ?? {}

//         if (meta.kind === 'booked_deal_payment' && meta.userId && meta.dealId) {
//           if (session.payment_status === 'paid') {
//             await markDealWonFromStripePayment({
//               userId: meta.userId,
//               dealId: meta.dealId,
//               agentRunId: meta.agentRunId ?? null,
//               amountTotalCents: session.amount_total,
//               currency: session.currency,
//               sessionId: session.id,
//             })
//           }
//           break
//         }

//         if (meta.kind === 'booked_pro_subscription' && meta.userId) {
//           const customerId =
//             extractCustomerId(session.customer) ?? (await ensureCustomer(meta.userId))
//           const subId =
//             typeof session.subscription === 'string'
//               ? session.subscription
//               : session.subscription?.id ?? null

//           await prisma.user.update({
//             where: { id: meta.userId },
//             data: {
//               plan: 'pro',
//               bookedEnabled: true,
//               ...(subId ? { stripeProSubscriptionId: subId } : {}),
//             },
//           })

//           await syncCustomerEntitlementsFromStripe(meta.userId, customerId).catch(() => {})
//           break
//         }

//         if (session.payment_status !== 'paid') break
//         if (meta.kind !== 'booked_credit_topup' || !meta.userId) break

//         // Canonical USD credit amount MUST come from validated `meta.packCents` when
//         // Adaptive Pricing presents in INR/EUR/SGD (`session.amount_total` is in presentment minor units).
//         const metaPackCents = Number(meta.packCents || 0)
//         const sessionIsUsd = !session.currency || session.currency.toLowerCase() === 'usd'
//         const amountCents = isValidTopupPack(metaPackCents)
//           ? metaPackCents
//           : sessionIsUsd && typeof session.amount_total === 'number' && session.amount_total > 0
//             ? session.amount_total
//             : metaPackCents

//         if (!Number.isInteger(amountCents) || amountCents <= 0) break

//         const customerId =
//           extractCustomerId(session.customer) ?? (await ensureCustomer(meta.userId))

//         let grantId: string | null = null
//         try {
//           await ensureMeteredSubscription(meta.userId)
//           const grant = await grantTopUpCredits({
//             customerId,
//             sessionId: session.id,
//             amountCents,
//             userId: meta.userId,
//           })
//           grantId = grant?.id ?? null
//         } catch (grantErr) {
//           console.warn('[stripe/webhook] non-fatal credit grant sync:', grantErr)
//         }

//         await recordTopUpFromCheckout({
//           userId: meta.userId,
//           sessionId: session.id,
//           amountCents,
//           creditGrantId: grantId,
//           presentmentCurrency: session.currency,
//           presentmentAmountTotal: session.amount_total,
//         })

//         const nextPlan = amountCents >= 25000 ? 'scale' : amountCents >= 10000 ? 'growth' : 'pro'
//         await prisma.user
//           .update({
//             where: { id: meta.userId },
//             data: { plan: nextPlan, bookedEnabled: true },
//           })
//           .catch(() => {})
//         break
//       }

//       case 'invoice.payment_failed': {
//         const invoice = event.data.object as Stripe.Invoice
//         const customerId = extractCustomerId(invoice.customer)
//         if (!customerId) break
//         const user = await findUserByStripeCustomer(customerId)
//         if (user) {
//           await pauseUserAgents(user.id, PAYMENT_FAILED_PAUSE_REASON)
//         }
//         break
//       }

//       case 'invoice.paid': {
//         const invoice = event.data.object as Stripe.Invoice
//         const customerId = extractCustomerId(invoice.customer)
//         if (!customerId) break
//         const user = await findUserByStripeCustomer(customerId)
//         if (user) {
//           await resumeAgentsAfterPaymentRecovery(user.id)
//         }
//         break
//       }

//       case 'billing.credit_grant.created': {
//         const grant = event.data.object as Stripe.Billing.CreditGrant
//         if (grant.metadata?.checkoutSessionId || grant.metadata?.outcomeId) break
//         if (grant.amount?.type !== 'monetary' || !grant.amount.monetary) break
//         if (grant.amount.monetary.currency.toLowerCase() !== 'usd') break

//         const customerId = extractCustomerId(grant.customer)
//         if (!customerId) break
//         const user = await findUserByStripeCustomer(customerId)
//         if (!user) break

//         await recordCreditGrantFromWebhook({
//           userId: user.id,
//           creditGrantId: grant.id,
//           amountCents: grant.amount.monetary.value,
//           name: grant.name,
//         })
//         break
//       }

//       case 'customer.subscription.deleted': {
//         const sub = event.data.object as Stripe.Subscription
//         const customerId = extractCustomerId(sub.customer)
//         if (!customerId) break
//         const user = await findUserByStripeCustomer(customerId)
//         if (!user) break

//         if (user.stripeProSubscriptionId === sub.id || sub.metadata?.app === 'outreachai-booked-pro') {
//           await prisma.user.update({
//             where: { id: user.id },
//             data: { stripeProSubscriptionId: null, plan: 'free', activeEntitlements: [] },
//           })
//           await syncCustomerEntitlementsFromStripe(user.id, customerId).catch(() => {})
//         } else {
//           await prisma.user.update({
//             where: { id: user.id },
//             data: { stripeSubscriptionId: null },
//           })
//           await pauseUserAgents(user.id, 'Metered billing subscription canceled')
//         }
//         break
//       }

//       case 'billing.alert.triggered': {
//         const alertTriggered = event.data.object as Stripe.Billing.AlertTriggered
//         const customerId = alertTriggered?.customer
//         if (customerId) {
//           const user = await findUserByStripeCustomer(customerId)
//           if (user) {
//             const title = alertTriggered.alert?.title ?? ''
//             await prisma.user.update({
//               where: { id: user.id },
//               data: { lowBalanceWarnedAt: new Date() },
//             })
//             if (title.includes('[CAP]')) {
//               await pauseUserAgents(user.id, BILLING_ALERT_CAP_REASON)
//             } else {
//               await triggerAutoRechargeIfConfigured({
//                 userId: user.id,
//                 customerId,
//                 alertId: alertTriggered.alert?.id ?? event.id,
//               }).catch((err) => {
//                 console.warn('[stripe/webhook] auto-recharge skipped:', err)
//               })
//             }
//           }
//         }
//         break
//       }

//       case 'entitlements.active_entitlement_summary.updated': {
//         const summary = event.data.object as Stripe.Entitlements.ActiveEntitlementSummary
//         const customerId = summary?.customer
//         if (!customerId) break
//         const user = await findUserByStripeCustomer(customerId)
//         if (user) {
//           const keys = (summary.entitlements?.data ?? []).map((item) => item.lookup_key)
//           await prisma.user.update({
//             where: { id: user.id },
//             data: {
//               activeEntitlements: keys,
//               plan: keys.length > 0 ? 'pro' : 'free',
//             },
//           })
//         }
//         break
//       }

//       default:
//         break
//     }
//   } catch (err) {
//     // Roll back the deduplication record on transient failure so Stripe retries cleanly.
//     await prisma.stripeEvent.delete({ where: { id: event.id } }).catch(() => {})
//     console.error(`[stripe/webhook] Handler failed for ${event.type}:`, err)
//     Sentry.captureException(err)
//     return NextResponse.json({ error: 'Webhook handler error' }, { status: 500 })
//   }

//   return NextResponse.json({ received: true })
// }
