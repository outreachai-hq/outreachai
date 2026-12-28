// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { describe, it } from 'vitest'

// The free version is covered by freeMode.test.ts.
describe.skip('billing (payments are turned off)', () => {
  it('uncomment the original tests below when payments come back', () => {})
})

// ===== ORIGINAL PAYMENT CODE =====
// import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
// import { NextRequest } from 'next/server'

// const stripeMocks = vi.hoisted(() => ({
//   constructEvent: vi.fn(),
//   checkoutCreate: vi.fn(),
//   checkoutRetrieve: vi.fn(),
//   customersCreate: vi.fn(),
//   customersRetrieve: vi.fn(),
//   pricesList: vi.fn(),
//   pricesCreate: vi.fn(),
//   subscriptionsCreate: vi.fn(),
//   creditGrantsCreate: vi.fn(),
//   creditSummaryRetrieve: vi.fn(),
//   creditTxnsList: vi.fn(),
//   invoicesCreatePreview: vi.fn(),
//   paymentLinksCreate: vi.fn(),
//   quotesCreate: vi.fn(),
//   quotesFinalize: vi.fn(),
//   paymentIntentsCreate: vi.fn(),
//   meterEventsCreate: vi.fn(),
//   meterAdjustmentsCreate: vi.fn(),
//   meterSummariesList: vi.fn(),
//   v2MeterSessionCreate: vi.fn(),
//   productsList: vi.fn(),
//   productsCreate: vi.fn(),
//   productsListFeatures: vi.fn(),
//   productsCreateFeature: vi.fn(),
//   metersList: vi.fn(),
//   alertsList: vi.fn(),
//   alertsCreate: vi.fn(),
//   featuresList: vi.fn(),
//   featuresCreate: vi.fn(),
//   activeEntitlementsList: vi.fn(),
//   portalConfigList: vi.fn(),
//   portalConfigCreate: vi.fn(),
//   portalSessionCreate: vi.fn(),
//   taxSettingsRetrieve: vi.fn(),
// }))

// vi.mock('stripe', () => ({
//   default: class MockStripe {
//     webhooks = { constructEvent: stripeMocks.constructEvent }
//     checkout = {
//       sessions: {
//         create: stripeMocks.checkoutCreate,
//         retrieve: stripeMocks.checkoutRetrieve,
//       },
//     }
//     customers = { create: stripeMocks.customersCreate, retrieve: stripeMocks.customersRetrieve }
//     prices = { list: stripeMocks.pricesList, create: stripeMocks.pricesCreate }
//     subscriptions = { create: stripeMocks.subscriptionsCreate }
//     invoices = { createPreview: stripeMocks.invoicesCreatePreview }
//     paymentLinks = { create: stripeMocks.paymentLinksCreate }
//     quotes = { create: stripeMocks.quotesCreate, finalizeQuote: stripeMocks.quotesFinalize }
//     paymentIntents = { create: stripeMocks.paymentIntentsCreate }
//     products = {
//       list: stripeMocks.productsList,
//       create: stripeMocks.productsCreate,
//       listFeatures: stripeMocks.productsListFeatures,
//       createFeature: stripeMocks.productsCreateFeature,
//     }
//     billing = {
//       creditGrants: { create: stripeMocks.creditGrantsCreate },
//       creditBalanceSummaries: { retrieve: stripeMocks.creditSummaryRetrieve },
//       creditBalanceTransactions: { list: stripeMocks.creditTxnsList },
//       meterEvents: { create: stripeMocks.meterEventsCreate },
//       meterEventAdjustments: { create: stripeMocks.meterAdjustmentsCreate },
//       meters: {
//         list: stripeMocks.metersList,
//         create: vi.fn(),
//         reactivate: vi.fn(),
//         listEventSummaries: stripeMocks.meterSummariesList,
//       },
//       alerts: { list: stripeMocks.alertsList, create: stripeMocks.alertsCreate },
//     }
//     v2 = {
//       billing: {
//         meterEventSession: { create: stripeMocks.v2MeterSessionCreate },
//       },
//     }
//     entitlements = {
//       features: { list: stripeMocks.featuresList, create: stripeMocks.featuresCreate },
//       activeEntitlements: { list: stripeMocks.activeEntitlementsList },
//     }
//     billingPortal = {
//       configurations: { list: stripeMocks.portalConfigList, create: stripeMocks.portalConfigCreate },
//       sessions: { create: stripeMocks.portalSessionCreate },
//     }
//     tax = {
//       settings: { retrieve: stripeMocks.taxSettingsRetrieve },
//     }
//   },
// }))

// vi.mock('@sentry/nextjs', () => ({
//   captureException: vi.fn(),
//   captureMessage: vi.fn(),
// }))

// import { prisma } from '@/lib/prisma'
// import { auth } from '@/lib/auth'
// import {
//   BOOKED_ENTITLEMENTS,
//   BILLING_ALERT_CAP_REASON,
//   PAYMENT_FAILED_PAUSE_REASON,
//   chargeOutcome,
//   createV2MeterEventStreamSession,
//   getTierUnitCents,
//   hasEntitlement,
//   recordTopUpFromCheckout,
//   refundOutcome,
//   REFUND_WINDOW_MS,
// } from '@/lib/billing'
// import { POST as postCheckout } from '@/app/api/stripe/checkout/route'
// import { POST as postPortal } from '@/app/api/stripe/portal/route'
// import { POST as postVerifySession } from '@/app/api/stripe/verify-session/route'
// import { GET as getPreview } from '@/app/api/stripe/preview/route'
// import { POST as postDealLink } from '@/app/api/stripe/deal-link/route'
// import { GET as getDemo, POST as postDemo } from '@/app/api/stripe/demo/route'
// import { POST as postUnlockContact } from '@/app/api/booked/runs/[id]/unlock-contact/route'
// import { applyContactEscrowToLead, getRunUnlockReason } from '@/lib/booked/contactEscrow'
// import { POST as postWebhook } from '@/app/api/stripe/webhook/route'
// import { GET as getBalance } from '@/app/api/billing/balance/route'
// import { POST as postRefund } from '@/app/api/billing/refund/route'
// import { GET as getReconcile } from '@/app/api/cron/reconcile-billing/route'
// import { GET as getMcp } from '@/app/api/mcp/route'

// const SAVED_ENV: Record<string, string | undefined> = {}
// const ENV_KEYS = [
//   'STRIPE_SECRET_KEY',
//   'STRIPE_WEBHOOK_SECRET',
//   'STRIPE_PRO_PRICE_ID',
//   'STRIPE_AUTOMATIC_TAX',
//   'CRON_SECRET',
//   'NEXT_PUBLIC_APP_URL',
// ]

// beforeEach(() => {
//   vi.clearAllMocks()
//   for (const k of ENV_KEYS) SAVED_ENV[k] = process.env[k]
//   process.env.STRIPE_SECRET_KEY = 'sk_test_mock_123'
//   process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock_123'
//   process.env.STRIPE_AUTOMATIC_TAX = 'false'
//   process.env.CRON_SECRET = 'cron_secret_123'
//   process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
//   vi.mocked(auth).mockResolvedValue({
//     user: { id: 'user_test_123', email: 'test@example.com', name: 'Test User' },
//   } as never)
// })

// afterEach(() => {
//   for (const k of ENV_KEYS) {
//     if (SAVED_ENV[k] === undefined) delete process.env[k]
//     else process.env[k] = SAVED_ENV[k]
//   }
// })

// describe('lib/billing/credits & graduated tiered pricing', () => {
//   it('calculates graduated volume tier prices across brackets for all 3 outcomes', () => {
//     expect(getTierUnitCents('lead_researched', 0)).toBe(5)
//     expect(getTierUnitCents('lead_researched', 999)).toBe(5)
//     expect(getTierUnitCents('lead_researched', 1000)).toBe(4)
//     expect(getTierUnitCents('lead_researched', 10000)).toBe(3)

//     expect(getTierUnitCents('positive_reply', 0)).toBe(200)
//     expect(getTierUnitCents('positive_reply', 50)).toBe(175)
//     expect(getTierUnitCents('positive_reply', 250)).toBe(150)

//     expect(getTierUnitCents('meeting_verified', 0)).toBe(2500)
//     expect(getTierUnitCents('meeting_verified', 10)).toBe(2200)
//     expect(getTierUnitCents('meeting_verified', 50)).toBe(2000)

//     expect(getTierUnitCents('contact_unlocked', 0)).toBe(150)
//     expect(getTierUnitCents('contact_unlocked', 100)).toBe(125)
//     expect(getTierUnitCents('contact_unlocked', 500)).toBe(100)
//   })

//   it('debits discounted tier-2 unit amount when monthly outcome count crosses bracket', async () => {
//     const debit = vi.fn().mockResolvedValue({ count: 1 })
//     const outcomeCreate = vi.fn().mockResolvedValue({ id: 'out_t2' })
//     const ledgerCreate = vi.fn().mockResolvedValue({ id: 'led_t2' })

//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: {
//           updateMany: debit,
//           findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalanceCents: 996 }),
//         },
//         outcome: {
//           findUnique: vi.fn().mockResolvedValue(null),
//           count: vi.fn().mockResolvedValue(1000),
//           create: outcomeCreate,
//         },
//         creditLedger: { create: ledgerCreate },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const res = await chargeOutcome('u1', 'run_t2', 'lead_researched')
//     expect(res).toMatchObject({ ok: true, chargedCents: 4, balanceAfterCents: 996 })
//     expect(debit).toHaveBeenCalledWith({
//       where: { id: 'u1', creditBalanceCents: { gte: 4 } },
//       data: { creditBalanceCents: { decrement: 4 } },
//     })
//   })

//   it('returns insufficient without writing Outcome when balance is below outcome price', async () => {
//     const outcomeCreate = vi.fn()
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), findUniqueOrThrow: vi.fn() },
//         outcome: { findUnique: vi.fn().mockResolvedValue(null), create: outcomeCreate },
//         creditLedger: { create: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const res = await chargeOutcome('u1', 'run1', 'lead_researched')
//     expect(res).toEqual({ ok: false, reason: 'insufficient' })
//     expect(outcomeCreate).not.toHaveBeenCalled()
//   })

//   it('reports an already-charged outcome as duplicate even when the balance is now too low', async () => {
//     const debit = vi.fn().mockResolvedValue({ count: 0 })
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { updateMany: debit, findUniqueOrThrow: vi.fn() },
//         outcome: { findUnique: vi.fn().mockResolvedValue({ id: 'out_existing' }), create: vi.fn() },
//         creditLedger: { create: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const res = await chargeOutcome('u1', 'run1', 'meeting_verified')
//     expect(res).toEqual({ ok: true, duplicate: true })
//     expect(debit).not.toHaveBeenCalled()
//   })

//   it('treats P2002 duplicate outcome charge as idempotent', async () => {
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn() },
//         outcome: {
//           findUnique: vi.fn().mockResolvedValue(null),
//           create: vi.fn().mockRejectedValue({ code: 'P2002' }),
//         },
//         creditLedger: { create: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const res = await chargeOutcome('u1', 'run1', 'lead_researched')
//     expect(res).toEqual({ ok: true, duplicate: true })
//   })

//   it('treats duplicate top-up checkoutSessionId as idempotent', async () => {
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5000 }) },
//         creditLedger: { create: vi.fn().mockRejectedValue({ code: 'P2002' }) },
//         bookedAgent: { updateMany: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const res = await recordTopUpFromCheckout({ userId: 'u1', sessionId: 'cs_dup', amountCents: 5000 })
//     expect(res).toEqual({ ok: true, duplicate: true })
//   })

//   it('uses MeterEventAdjustment for synced refunds under 24h and promotional CreditGrant after 24h', async () => {
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         outcome: {
//           updateMany: vi.fn().mockResolvedValue({ count: 1 }),
//           findUniqueOrThrow: vi.fn().mockResolvedValue({
//             id: 'out_1',
//             type: 'positive_reply',
//             amount: 2,
//             amountCents: 200,
//             createdAt: new Date(Date.now() - 60_000),
//             stripeSyncedAt: new Date(),
//           }),
//         },
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5200 }) },
//         creditLedger: { create: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const r1 = await refundOutcome({ userId: 'u1', outcomeId: 'out_1' })
//     expect(r1).toMatchObject({ ok: true, refundCents: 200, stripeAction: 'meter_adjustment' })
//     expect(stripeMocks.meterAdjustmentsCreate).toHaveBeenCalledWith({
//       event_name: 'booked_positive_reply',
//       type: 'cancel',
//       cancel: { identifier: 'out_1' },
//     })

//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'u1',
//       email: 'a@b.com',
//       name: 'A',
//       stripeCustomerId: 'cus_1',
//     } as never)
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         outcome: {
//           updateMany: vi.fn().mockResolvedValue({ count: 1 }),
//           findUniqueOrThrow: vi.fn().mockResolvedValue({
//             id: 'out_2',
//             type: 'meeting_verified',
//             amount: 25,
//             amountCents: 2500,
//             createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
//             stripeSyncedAt: new Date(),
//           }),
//         },
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 7700 }) },
//         creditLedger: { create: vi.fn() },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const r2 = await refundOutcome({ userId: 'u1', outcomeId: 'out_2' })
//     expect(r2).toMatchObject({ ok: true, refundCents: 2500, stripeAction: 'promotional_credit_grant' })
//     expect(stripeMocks.creditGrantsCreate).toHaveBeenCalledTimes(1)
//   })
// })

// describe('refund window', () => {
//   it('only claims outcomes created inside the 7-day refund window', async () => {
//     const updateMany = vi.fn().mockResolvedValue({ count: 0 })
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = { outcome: { updateMany } }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     const before = Date.now()
//     const res = await refundOutcome({ userId: 'u1', outcomeId: 'old_out' })
//     expect(res).toEqual({ ok: false, reason: 'not_found_already_refunded_or_expired' })

//     const where = updateMany.mock.calls[0][0].where
//     expect(where.status).toBe('charged')
//     const cutoff = (where.createdAt.gte as Date).getTime()
//     expect(cutoff).toBeGreaterThanOrEqual(before - REFUND_WINDOW_MS)
//     expect(cutoff).toBeLessThanOrEqual(Date.now() - REFUND_WINDOW_MS + 5)
//   })
// })

// describe('Stripe & billing API routes + Control Plane webhooks', () => {
//   it('checkout enables Adaptive Pricing + Tax ID collection on top-ups and supports Pro subscription mode', async () => {
//     vi.mocked(auth).mockResolvedValueOnce(null as never)
//     const r401 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{}' }))
//     expect(r401.status).toBe(401)

//     process.env.STRIPE_SECRET_KEY = 'sk_disabled'
//     const r503 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{"packCents":5000}' }))
//     expect(r503.status).toBe(503)

//     process.env.STRIPE_SECRET_KEY = 'sk_test_mock_123'
//     const r400 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{"packCents":123}' }))
//     expect(r400.status).toBe(400)

//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'user_test_123',
//       email: 'test@example.com',
//       name: 'Test User',
//       stripeCustomerId: 'cus_123',
//       stripeSubscriptionId: 'sub_123',
//     } as never)
//     stripeMocks.checkoutCreate.mockResolvedValueOnce({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' })

//     const r200 = await postCheckout(
//       new NextRequest('http://localhost/api/stripe/checkout', {
//         method: 'POST',
//         body: JSON.stringify({ packCents: 10000, returnPath: '/billing' }),
//       }),
//     )
//     expect(r200.status).toBe(200)
//     expect(await r200.json()).toMatchObject({ url: 'https://checkout.stripe.com/c/pay/cs_1', sessionId: 'cs_1' })
//     expect(stripeMocks.checkoutCreate).toHaveBeenCalledWith(
//       expect.objectContaining({
//         mode: 'payment',
//         adaptive_pricing: { enabled: true },
//         tax_id_collection: { enabled: true },
//         billing_address_collection: 'required',
//         success_url: 'http://localhost:3000/billing?billing=success&session_id={CHECKOUT_SESSION_ID}',
//       }),
//     )

//     // Embedded Checkout mode returns clientSecret with ui_mode: 'embedded'
//     stripeMocks.checkoutCreate.mockResolvedValueOnce({
//       id: 'cs_emb_1',
//       url: null,
//       client_secret: 'cs_emb_1_secret_xyz',
//     })
//     const rEmb = await postCheckout(
//       new NextRequest('http://localhost/api/stripe/checkout', {
//         method: 'POST',
//         body: JSON.stringify({ packCents: 5000, embedded: true, returnPath: '/billing' }),
//       }),
//     )
//     expect(rEmb.status).toBe(200)
//     expect(await rEmb.json()).toMatchObject({
//       clientSecret: 'cs_emb_1_secret_xyz',
//       sessionId: 'cs_emb_1',
//     })
//     expect(stripeMocks.checkoutCreate).toHaveBeenLastCalledWith(
//       expect.objectContaining({
//         ui_mode: 'embedded_page',
//         return_url: 'http://localhost:3000/billing?billing=success&session_id={CHECKOUT_SESSION_ID}',
//       }),
//     )

//     process.env.STRIPE_PRO_PRICE_ID = 'price_pro_mock'
//     stripeMocks.checkoutCreate.mockResolvedValueOnce({ id: 'cs_pro', url: 'https://checkout.stripe.com/c/pay/cs_pro' })
//     const rPro = await postCheckout(
//       new NextRequest('http://localhost/api/stripe/checkout', {
//         method: 'POST',
//         body: JSON.stringify({ kind: 'pro_subscription', currency: 'sgd', returnPath: '/billing' }),
//       }),
//     )
//     expect(rPro.status).toBe(200)
//     expect(stripeMocks.checkoutCreate).toHaveBeenLastCalledWith(
//       expect.objectContaining({
//         mode: 'subscription',
//         currency: 'sgd',
//         line_items: [{ price: 'price_pro_mock', quantity: 1 }],
//       }),
//     )
//   })

//   it('verify-session credits wallet immediately on redirect and safely handles INR Adaptive Pricing', async () => {
//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'user_test_123',
//       email: 'test@example.com',
//       stripeCustomerId: 'cus_123',
//       stripeSubscriptionId: 'sub_123',
//     } as never)
//     stripeMocks.checkoutRetrieve.mockResolvedValueOnce({
//       id: 'cs_test_demo_100',
//       payment_status: 'paid',
//       currency: 'inr',
//       amount_total: 870000, // ₹8,700.00 in paise for $100 pack
//       customer: 'cus_123',
//       metadata: { userId: 'user_test_123', kind: 'booked_credit_topup', packCents: '10000' },
//     })
//     stripeMocks.creditGrantsCreate.mockResolvedValueOnce({ id: 'cg_100' })
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 10000 }) },
//         creditLedger: { create: vi.fn().mockResolvedValue({ id: 'led_1' }) },
//         bookedAgent: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })
//     vi.mocked(prisma.user.update).mockResolvedValueOnce({} as never)

//     const res = await postVerifySession(
//       new NextRequest('http://localhost/api/stripe/verify-session', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({ sessionId: 'cs_test_demo_100' }),
//       }),
//     )
//     expect(res.status).toBe(200)
//     expect(await res.json()).toEqual({
//       verified: true,
//       duplicate: false,
//       amountCents: 10000,
//       plan: 'growth',
//     })
//     expect(prisma.user.update).toHaveBeenCalledWith({
//       where: { id: 'user_test_123' },
//       data: { plan: 'growth', bookedEnabled: true },
//     })
//   })

//   it('grants exact USD packCents even when Adaptive Pricing settles checkout in INR via webhook', async () => {
//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'u1',
//       email: 'a@b.com',
//       name: 'A',
//       stripeCustomerId: 'cus_in',
//       stripeSubscriptionId: 'sub_metered_1',
//     } as never)
//     vi.mocked(prisma.user.update).mockResolvedValueOnce({} as never)
//     stripeMocks.creditGrantsCreate.mockResolvedValueOnce({ id: 'cg_inr_50' })
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5000 }) },
//         creditLedger: { create: vi.fn().mockResolvedValue({ id: 'led_1' }) },
//         bookedAgent: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })

//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_adaptive_inr',
//       type: 'checkout.session.completed',
//       data: {
//         object: {
//           id: 'cs_adaptive_inr',
//           payment_status: 'paid',
//           customer: 'cus_in',
//           currency: 'inr',
//           amount_total: 435000,
//           metadata: {
//             userId: 'u1',
//             kind: 'booked_credit_topup',
//             packCents: '5000',
//           },
//         },
//       },
//     })

//     const res = await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(res.status).toBe(200)
//     expect(stripeMocks.creditGrantsCreate).toHaveBeenCalledWith(
//       expect.objectContaining({
//         amount: { type: 'monetary', monetary: { currency: 'usd', value: 5000 } },
//       }),
//       expect.anything(),
//     )
//   })

//   it('pauses agents on invoice.payment_failed and resumes them on invoice.paid or Portal credit_grant.created', async () => {
//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'u1' } as never)
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_fail_1',
//       type: 'invoice.payment_failed',
//       data: { object: { customer: 'cus_1' } },
//     })

//     await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(prisma.bookedAgent.updateMany).toHaveBeenCalledWith({
//       where: { userId: 'u1', status: { in: ['running', 'idle'] } },
//       data: { status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//     })

//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'u1' } as never)
//     vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ creditBalanceCents: 2500 } as never)
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_paid_1',
//       type: 'invoice.paid',
//       data: { object: { customer: 'cus_1' } },
//     })

//     await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(prisma.bookedAgent.updateMany).toHaveBeenLastCalledWith({
//       where: {
//         userId: 'u1',
//         OR: [
//           { status: 'out_of_credits' },
//           { status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//         ],
//       },
//       data: { status: 'running', pausedReason: null },
//     })

//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'u1' } as never)
//     const resumeAgents = vi.fn()
//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
//       const tx = {
//         creditLedger: {
//           findFirst: vi.fn().mockResolvedValue(null),
//           create: vi.fn().mockResolvedValue({ id: 'led_portal' }),
//         },
//         user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 10000 }) },
//         bookedAgent: { updateMany: resumeAgents },
//       }
//       return (cb as (t: typeof tx) => unknown)(tx)
//     })
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_cg_portal',
//       type: 'billing.credit_grant.created',
//       data: {
//         object: {
//           id: 'cg_portal_100',
//           customer: 'cus_1',
//           name: 'Customer Portal Top-Up',
//           amount: { type: 'monetary', monetary: { currency: 'usd', value: 10000 } },
//           metadata: {},
//         },
//       },
//     })

//     const cgRes = await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(cgRes.status).toBe(200)
//     expect(resumeAgents).toHaveBeenCalled()
//   })

//   it('syncs Stripe Entitlements and enforces [CAP] Billing Alerts via webhook', async () => {
//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'u_pro' } as never)
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_ent_1',
//       type: 'entitlements.active_entitlement_summary.updated',
//       data: {
//         object: {
//           customer: 'cus_pro',
//           entitlements: {
//             data: [
//               { lookup_key: BOOKED_ENTITLEMENTS.autopilot.lookupKey },
//               { lookup_key: BOOKED_ENTITLEMENTS.scale_volume.lookupKey },
//             ],
//           },
//         },
//       },
//     })

//     await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(prisma.user.update).toHaveBeenCalledWith({
//       where: { id: 'u_pro' },
//       data: {
//         activeEntitlements: ['booked_pro_autopilot', 'booked_pro_scale_volume'],
//         plan: 'pro',
//       },
//     })
//     expect(
//       hasEntitlement(
//         { plan: 'free', activeEntitlements: ['booked_pro_scale_volume'] },
//         BOOKED_ENTITLEMENTS.scale_volume.lookupKey,
//       ),
//     ).toBe(true)

//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     vi.mocked(prisma.user.findFirst).mockResolvedValueOnce({ id: 'u_pro' } as never)
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_alert_cap',
//       type: 'billing.alert.triggered',
//       data: {
//         object: {
//           customer: 'cus_pro',
//           alert: { title: '[CAP] Budget 100% (cus_pro)' },
//         },
//       },
//     })

//     await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(prisma.bookedAgent.updateMany).toHaveBeenCalledWith({
//       where: { userId: 'u_pro', status: { in: ['running', 'idle'] } },
//       data: { status: 'paused', pausedReason: BILLING_ALERT_CAP_REASON },
//     })
//   })

//   it('portal route creates session with payment_method_update deep link and returnPath support', async () => {
//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'user_test_123',
//       email: 'test@example.com',
//       stripeCustomerId: 'cus_123',
//     } as never)
//     stripeMocks.portalConfigList.mockResolvedValueOnce({ data: [{ id: 'bpc_1', active: true }] })
//     stripeMocks.portalSessionCreate.mockResolvedValueOnce({ url: 'https://billing.stripe.com/session/1' })

//     const res = await postPortal(
//       new NextRequest('http://localhost/api/stripe/portal', {
//         method: 'POST',
//         body: JSON.stringify({ flow: 'payment_method_update', returnPath: '/billing' }),
//       }),
//     )
//     expect(res.status).toBe(200)
//     expect(stripeMocks.portalSessionCreate).toHaveBeenCalledWith(
//       expect.objectContaining({
//         customer: 'cus_123',
//         configuration: 'bpc_1',
//         flow_data: { type: 'payment_method_update' },
//         return_url: 'http://localhost:3000/billing',
//       }),
//     )
//   })

//   it('webhook rejects missing/bad signature and deduplicates replayed Stripe events', async () => {
//     const rMissing = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', { method: 'POST', body: '{}' }))
//     expect(rMissing.status).toBe(400)

//     stripeMocks.constructEvent.mockImplementationOnce(() => { throw new Error('Bad sig') })
//     const rBad = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', {
//       method: 'POST',
//       headers: { 'stripe-signature': 'bad' },
//       body: '{}',
//     }))
//     expect(rBad.status).toBe(400)

//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_dup',
//       type: 'checkout.session.completed',
//       data: { object: {} },
//     })
//     vi.mocked(prisma.stripeEvent.create).mockRejectedValueOnce({ code: 'P2002' } as never)

//     const rDup = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', {
//       method: 'POST',
//       headers: { 'stripe-signature': 'ok' },
//       body: '{}',
//     }))
//     expect(rDup.status).toBe(200)
//     expect(await rDup.json()).toEqual({ received: true, duplicate: true })
//     expect(stripeMocks.creditGrantsCreate).not.toHaveBeenCalled()
//   })

//   it('balance and refund routes enforce auth', async () => {
//     vi.mocked(auth).mockResolvedValueOnce(null as never)
//     expect((await getBalance()).status).toBe(401)

//     vi.mocked(auth).mockResolvedValueOnce(null as never)
//     expect((await postRefund(new NextRequest('http://localhost/api/billing/refund', { method: 'POST', body: '{}' }))).status).toBe(401)
//   })

//   it('reconcile-billing cron requires CRON_SECRET and detects mismatches', async () => {
//     const r401 = await getReconcile(new NextRequest('http://localhost/api/cron/reconcile-billing'))
//     expect(r401.status).toBe(401)

//     vi.mocked(prisma.outcome.findMany).mockResolvedValueOnce([])
//     vi.mocked(prisma.user.findMany).mockResolvedValueOnce([
//       { id: 'u1', email: 'a@b.com', creditBalanceCents: 100 },
//     ] as never)
//     vi.mocked(prisma.creditLedger.groupBy).mockResolvedValueOnce([
//       { userId: 'u1', _sum: { amountCents: 50 } },
//     ] as never)

//     const r500 = await getReconcile(new NextRequest('http://localhost/api/cron/reconcile-billing', {
//       headers: { authorization: 'Bearer cron_secret_123' },
//     }))
//     expect(r500.status).toBe(500)
//   })

//   it('supports Live Control Plane preview, Agentic Deal Payment Links -> Closed Won, v2 Meter Sessions & MCP tools', async () => {
//     // 1. Live Control Plane Inspector (/api/stripe/preview)
//     vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
//       creditBalanceCents: 9500,
//       stripeCustomerId: 'cus_insp',
//       stripeSubscriptionId: 'sub_insp',
//       stripeProSubscriptionId: null,
//     } as never)
//     vi.mocked(prisma.outcome.aggregate).mockResolvedValueOnce({ _sum: { amountCents: 20400 } } as never)
//     vi.mocked(prisma.agentEvent.count).mockResolvedValueOnce(40 as never)
//     stripeMocks.creditSummaryRetrieve.mockResolvedValueOnce({
//       balances: [
//         {
//           available_balance: { monetary: { currency: 'usd', value: 9500 } },
//           ledger_balance: { monetary: { currency: 'usd', value: 9500 } },
//         },
//       ],
//     })
//     stripeMocks.creditTxnsList.mockResolvedValueOnce({ data: [] })
//     stripeMocks.invoicesCreatePreview
//       .mockResolvedValueOnce({
//         subtotal: 6000,
//         amount_due: 0,
//         currency: 'usd',
//         period_end: 1800000000,
//         total_pretax_credit_amounts: [{ amount: 6000 }],
//         lines: { data: [{ description: '1000 × Lead Researched', quantity: 1000, amount: 5000 }] },
//       })
//       .mockResolvedValueOnce({ amount_due: 4900, currency: 'usd' })
//     process.env.STRIPE_PRO_PRICE_ID = 'price_pro_mock'
//     stripeMocks.metersList.mockResolvedValueOnce({ data: [] })

//     const prevRes = await getPreview()
//     expect(prevRes.status).toBe(200)
//     const prevJson = await prevRes.json()
//     expect(prevJson.creditSummary.stripeAvailableCents).toBe(9500)
//     expect(prevJson.upcomingInvoice.subtotalCents).toBe(6000)
//     expect(prevJson.unitEconomics.grossMarginPercent).toBeGreaterThan(95)

//     // 2. Agentic Deal Payment Link + Finalized Quote (/api/stripe/deal-link) -> Closed Won Webhook
//     vi.mocked(prisma.pipeline.findFirst).mockResolvedValue({
//       id: 'pipe_1',
//       stages: [
//         { id: 'st_prop', name: 'Meeting booked', position: 0, probability: 60, type: 'open' },
//         { id: 'st_won', name: 'Closed Won', position: 1, probability: 100, type: 'won' },
//       ],
//     } as never)
//     vi.mocked(prisma.deal.create).mockResolvedValueOnce({ id: 'deal_agent_1' } as never)
//     vi.mocked(prisma.deal.update).mockResolvedValue({ id: 'deal_agent_1', status: 'won' } as never)
//     vi.mocked(prisma.dealActivity.create).mockResolvedValue({} as never)
//     stripeMocks.productsCreate.mockResolvedValueOnce({ id: 'prod_deal_1' })
//     stripeMocks.pricesCreate.mockResolvedValueOnce({ id: 'price_deal_1' })
//     stripeMocks.paymentLinksCreate.mockResolvedValueOnce({
//       id: 'plink_1',
//       url: 'https://buy.stripe.com/test_plink_1',
//     })
//     stripeMocks.customersCreate.mockResolvedValueOnce({ id: 'cus_prospect_1' })
//     stripeMocks.quotesCreate.mockResolvedValueOnce({ id: 'qt_1', status: 'draft' })
//     stripeMocks.quotesFinalize.mockResolvedValueOnce({ id: 'qt_1', status: 'open' })

//     const dlRes = await postDealLink(
//       new NextRequest('http://localhost/api/stripe/deal-link', {
//         method: 'POST',
//         body: JSON.stringify({ title: 'NordPay Annual License', amountCents: 250000, createQuote: true }),
//       }),
//     )
//     expect(dlRes.status).toBe(200)
//     const dlJson = await dlRes.json()
//     expect(dlJson).toMatchObject({
//       dealId: 'deal_agent_1',
//       paymentLinkId: 'plink_1',
//       url: 'https://buy.stripe.com/test_plink_1',
//       quoteId: 'qt_1',
//       quoteStatus: 'open',
//     })

//     // Prospect pays Payment Link -> Webhook marks CRM Deal Closed Won!
//     vi.mocked(prisma.stripeEvent.create).mockResolvedValueOnce({} as never)
//     stripeMocks.constructEvent.mockReturnValueOnce({
//       id: 'evt_deal_paid_1',
//       type: 'checkout.session.completed',
//       data: {
//         object: {
//           id: 'cs_deal_paid_1',
//           payment_status: 'paid',
//           amount_total: 250000,
//           currency: 'usd',
//           metadata: {
//             kind: 'booked_deal_payment',
//             userId: 'user_test_123',
//             dealId: 'deal_agent_1',
//           },
//         },
//       },
//     })
//     const whWon = await postWebhook(
//       new NextRequest('http://localhost/api/stripe/webhook', {
//         method: 'POST',
//         headers: { 'stripe-signature': 'ok' },
//         body: '{}',
//       }),
//     )
//     expect(whWon.status).toBe(200)
//     expect(prisma.deal.update).toHaveBeenLastCalledWith(
//       expect.objectContaining({
//         where: { id: 'deal_agent_1' },
//         data: expect.objectContaining({ status: 'won', probability: 100, stageId: 'st_won' }),
//       }),
//     )

//     // 3. Stripe v2 Meter Event Session & MCP Tool Registration
//     stripeMocks.v2MeterSessionCreate.mockResolvedValueOnce({
//       id: 'mes_v2_1',
//       authentication_token: 'mst_secret_1',
//       expires_at: '2026-12-13T04:00:00Z',
//     })
//     const v2Session = await createV2MeterEventStreamSession()
//     expect(v2Session.id).toBe('mes_v2_1')

//     const mcpHealth = await getMcp()
//     const mcpJson = await mcpHealth.json()
//     expect(mcpJson.tools).toEqual(
//       expect.arrayContaining([
//         'stripe_get_credit_budget',
//         'stripe_preview_upcoming_invoice',
//         'stripe_create_deal_payment_link',
//         'stripe_dispute_outcome_refund',
//       ]),
//     )
//   })

//   it('serves unified /api/stripe/demo snapshot & interactive state-machine actions', async () => {
//     vi.mocked(auth).mockResolvedValueOnce(null as never)
//     expect((await getDemo()).status).toBe(401)

//     vi.mocked(prisma.user.findUnique).mockResolvedValue({
//       id: 'user_test_123',
//       email: 'test@example.com',
//       name: 'Test User',
//       plan: 'pro',
//       activeEntitlements: ['booked_autopilot'],
//       creditBalanceCents: 7500,
//       lowBalanceWarnedAt: null,
//       stripeCustomerId: null,
//       stripeSubscriptionId: null,
//       stripeProSubscriptionId: null,
//     } as never)
//     vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValueOnce({
//       id: 'agent_demo_1',
//       name: 'Demo Agent',
//       status: 'running',
//       pausedReason: null,
//       mode: 'autopilot',
//       dailyNewLeads: 100,
//       monthlyBudgetCents: 25000,
//       leadsResearched: 10,
//       repliesReceived: 2,
//       meetingsBooked: 1,
//       totalSpent: 29.5,
//       lastTickAt: new Date(),
//     } as never)
//     vi.mocked(prisma.deal.findMany).mockResolvedValueOnce([] as never)
//     vi.mocked(prisma.outcome.findMany).mockResolvedValueOnce([] as never)
//     vi.mocked(prisma.creditLedger.findMany).mockResolvedValueOnce([] as never)
//     vi.mocked(prisma.outcome.aggregate).mockResolvedValueOnce({ _sum: { amountCents: 2950 } } as never)
//     vi.mocked(prisma.agentEvent.count).mockResolvedValueOnce(5 as never)

//     const snapRes = await getDemo()
//     expect(snapRes.status).toBe(200)
//     const snapJson = await snapRes.json()
//     expect(snapJson.user.creditBalanceCents).toBe(7500)
//     expect(snapJson.mcpTools.length).toBeGreaterThanOrEqual(4)

//     stripeMocks.v2MeterSessionCreate.mockResolvedValueOnce({
//       id: 'mes_demo_v2',
//       authentication_token: 'mst_demo_secret_token_123456',
//       expires_at: '2026-12-13T05:00:00Z',
//     })
//     const v2Res = await postDemo(
//       new NextRequest('http://localhost/api/stripe/demo', {
//         method: 'POST',
//         body: JSON.stringify({ action: 'mint_v2_session' }),
//       }),
//     )
//     expect(v2Res.status).toBe(200)
//     const v2Json = await v2Res.json()
//     expect(v2Json.id).toBe('mes_demo_v2')
//   })

//   it('allows zero-login public judge sandbox on /api/stripe/demo?publicDemo=1 in test mode and blocks sk_live_', async () => {
//     vi.mocked(auth).mockResolvedValue(null as never)
//     vi.mocked(prisma.user.findUnique)
//       .mockResolvedValueOnce({ id: 'judge_sandbox_1' } as never)
//       .mockResolvedValueOnce({
//         id: 'judge_sandbox_1',
//         email: 'demo@booked.agent',
//         name: 'Stripe Hackathon Judge (Public Sandbox)',
//         plan: 'pro',
//         activeEntitlements: [],
//         creditBalanceCents: 5000,
//         lowBalanceWarnedAt: null,
//         stripeCustomerId: null,
//         stripeSubscriptionId: null,
//         stripeProSubscriptionId: null,
//       } as never)
//       .mockResolvedValueOnce({
//         creditBalanceCents: 5000,
//         stripeCustomerId: null,
//         stripeSubscriptionId: null,
//         stripeProSubscriptionId: null,
//       } as never)

//     const pubRes = await getDemo(
//       new NextRequest('http://localhost/api/stripe/demo?publicDemo=1'),
//     )
//     expect(pubRes.status).toBe(200)
//     const pubJson = await pubRes.json()
//     expect(pubJson.publicSandboxActive).toBe(true)

//     // Block public judge sandbox if a live Stripe key is ever configured
//     process.env.STRIPE_SECRET_KEY = 'sk_live_never_allow_public_sandbox'
//     const blockedRes = await getDemo(
//       new NextRequest('http://localhost/api/stripe/demo?publicDemo=1'),
//     )
//     expect(blockedRes.status).toBe(401)
//   })

//   it('enforces Contact PII Escrow until reply/meeting or $1.50 Stripe-metered buyout', async () => {
//     const rawLead = {
//       id: 'lead_esc_1',
//       firstName: 'Priya',
//       lastName: 'Nair',
//       email: 'priya.nair@apextreasury.io',
//       company: 'Apex Treasury US',
//       headline: 'VP Finance',
//       score: 86,
//       linkedinUrl: 'https://linkedin.com/in/priyanair',
//     }

//     // 1. Escrowed at $0.05 waiting_reply step
//     expect(getRunUnlockReason({ currentStep: 'waiting_reply', outcomes: [{ type: 'lead_researched', status: 'charged' }] })).toBeNull()
//     const masked = applyContactEscrowToLead(rawLead, false)
//     expect(masked.lastName).toBe('N.')
//     expect(masked.email).toBe('p••••@a••••••.io')
//     expect(masked.company).toBe('A••• Tr•••••• US')
//     expect(masked.linkedinUrl).toBeNull()

//     // 2. Automatically unlocked once positive_reply or meeting_verified is reached
//     expect(getRunUnlockReason({ currentStep: 'booking', replyClass: 'interested' })).toBe('positive_reply')
//     expect(getRunUnlockReason({ currentStep: 'meeting_verified', meetingVerified: true })).toBe('verified_meeting')

//     // 3. 1-Click Paid Unlock ($1.50 = 150 cents) debits wallet & reveals full PII
//     vi.mocked(prisma.agentRun.findUnique).mockResolvedValueOnce({
//       id: 'run_esc_1',
//       currentStep: 'waiting_reply',
//       replyClass: null,
//       meetingVerified: false,
//       agent: { id: 'ag_1', userId: 'user_test_123' },
//       lead: rawLead,
//       outcomes: [{ type: 'lead_researched', status: 'charged' }],
//     } as never)

//     vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) =>
//       fn({
//         outcome: {
//           findUnique: vi.fn().mockResolvedValue(null),
//           count: vi.fn().mockResolvedValue(0),
//           create: vi.fn().mockResolvedValue({ id: 'out_unlock_1', amountCents: 150 }),
//         },
//         user: {
//           updateMany: vi.fn().mockResolvedValue({ count: 1 }),
//           findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalanceCents: 4850 }),
//         },
//         creditLedger: { create: vi.fn().mockResolvedValue({ id: 'led_unlock_1' }) },
//       } as never),
//     )
//     vi.mocked(prisma.outcome.findMany).mockResolvedValueOnce([
//       {
//         id: 'out_unlock_1',
//         userId: 'user_test_123',
//         type: 'contact_unlocked',
//         createdAt: new Date(),
//         user: { stripeCustomerId: 'cus_esc_1', stripeSubscriptionId: 'sub_esc_1' },
//       },
//     ] as never)
//     vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
//       id: 'user_test_123',
//       email: 'test@example.com',
//       name: 'Test User',
//       stripeCustomerId: 'cus_esc_1',
//       stripeSubscriptionId: 'sub_esc_1',
//     } as never)
//     stripeMocks.meterEventsCreate.mockResolvedValueOnce({ identifier: 'outcome_out_unlock_1' })

//     const unlockRes = await postUnlockContact(
//       new NextRequest('http://localhost/api/booked/runs/run_esc_1/unlock-contact', { method: 'POST' }),
//       { params: Promise.resolve({ id: 'run_esc_1' }) },
//     )
//     expect(unlockRes.status).toBe(200)
//     const unlockJson = await unlockRes.json()
//     expect(unlockJson.ok).toBe(true)
//     expect(unlockJson.chargedCents).toBe(150)
//     expect(unlockJson.lead.email).toBe('priya.nair@apextreasury.io')
//     expect(unlockJson.lead.linkedinUrl).toBe('https://linkedin.com/in/priyanair')
//     expect(stripeMocks.meterEventsCreate).toHaveBeenCalledWith(
//       expect.objectContaining({ event_name: 'booked_contact_unlocked' }),
//     )
//   })
// })
