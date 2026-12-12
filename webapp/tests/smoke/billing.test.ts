import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const stripeMocks = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  checkoutCreate: vi.fn(),
  checkoutRetrieve: vi.fn(),
  customersCreate: vi.fn(),
  pricesList: vi.fn(),
  subscriptionsCreate: vi.fn(),
  creditGrantsCreate: vi.fn(),
  meterEventsCreate: vi.fn(),
  meterAdjustmentsCreate: vi.fn(),
  productsList: vi.fn(),
  metersList: vi.fn(),
}))

vi.mock('stripe', () => ({
  default: class MockStripe {
    webhooks = { constructEvent: stripeMocks.constructEvent }
    checkout = { sessions: { create: stripeMocks.checkoutCreate, retrieve: stripeMocks.checkoutRetrieve } }
    customers = { create: stripeMocks.customersCreate }
    prices = { list: stripeMocks.pricesList, create: vi.fn() }
    subscriptions = { create: stripeMocks.subscriptionsCreate }
    products = { list: stripeMocks.productsList, create: vi.fn() }
    billing = {
      creditGrants: { create: stripeMocks.creditGrantsCreate },
      meterEvents: { create: stripeMocks.meterEventsCreate },
      meterEventAdjustments: { create: stripeMocks.meterAdjustmentsCreate },
      meters: { list: stripeMocks.metersList, create: vi.fn(), reactivate: vi.fn() },
    }
  },
}))

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}))

import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { chargeOutcome, recordTopUpFromCheckout, refundOutcome, REFUND_WINDOW_MS } from '@/lib/billing'
import { POST as postCheckout } from '@/app/api/stripe/checkout/route'
import { POST as postVerifySession } from '@/app/api/stripe/verify-session/route'
import { POST as postWebhook } from '@/app/api/stripe/webhook/route'
import { GET as getBalance } from '@/app/api/billing/balance/route'
import { POST as postRefund } from '@/app/api/billing/refund/route'
import { GET as getReconcile } from '@/app/api/cron/reconcile-billing/route'

const SAVED_ENV: Record<string, string | undefined> = {}
const ENV_KEYS = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'CRON_SECRET', 'NEXT_PUBLIC_APP_URL']

beforeEach(() => {
  vi.clearAllMocks()
  for (const k of ENV_KEYS) SAVED_ENV[k] = process.env[k]
  process.env.STRIPE_SECRET_KEY = 'sk_test_mock_123'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_mock_123'
  process.env.CRON_SECRET = 'cron_secret_123'
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
  vi.mocked(auth).mockResolvedValue({
    user: { id: 'user_test_123', email: 'test@example.com', name: 'Test User' },
  } as never)
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (SAVED_ENV[k] === undefined) delete process.env[k]
    else process.env[k] = SAVED_ENV[k]
  }
})

describe('lib/billing/credits', () => {
  it('returns insufficient without writing Outcome when balance is below outcome price', async () => {
    const outcomeCreate = vi.fn()
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        user: { updateMany: vi.fn().mockResolvedValue({ count: 0 }), findUniqueOrThrow: vi.fn() },
        outcome: { findUnique: vi.fn().mockResolvedValue(null), create: outcomeCreate },
        creditLedger: { create: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const res = await chargeOutcome('u1', 'run1', 'lead_researched')
    expect(res).toEqual({ ok: false, reason: 'insufficient' })
    expect(outcomeCreate).not.toHaveBeenCalled()
  })

  it('reports an already-charged outcome as duplicate even when the balance is now too low', async () => {
    const debit = vi.fn().mockResolvedValue({ count: 0 })
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        user: { updateMany: debit, findUniqueOrThrow: vi.fn() },
        outcome: { findUnique: vi.fn().mockResolvedValue({ id: 'out_existing' }), create: vi.fn() },
        creditLedger: { create: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const res = await chargeOutcome('u1', 'run1', 'meeting_verified')
    expect(res).toEqual({ ok: true, duplicate: true })
    expect(debit).not.toHaveBeenCalled()
  })

  it('treats P2002 duplicate outcome charge as idempotent', async () => {
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findUniqueOrThrow: vi.fn() },
        outcome: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockRejectedValue({ code: 'P2002' }) },
        creditLedger: { create: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const res = await chargeOutcome('u1', 'run1', 'lead_researched')
    expect(res).toEqual({ ok: true, duplicate: true })
  })

  it('treats duplicate top-up checkoutSessionId as idempotent', async () => {
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5000 }) },
        creditLedger: { create: vi.fn().mockRejectedValue({ code: 'P2002' }) },
        bookedAgent: { updateMany: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const res = await recordTopUpFromCheckout({ userId: 'u1', sessionId: 'cs_dup', amountCents: 5000 })
    expect(res).toEqual({ ok: true, duplicate: true })
  })

  it('uses MeterEventAdjustment for synced refunds under 24h and promotional CreditGrant after 24h', async () => {
    // Under 24h
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        outcome: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'out_1',
            type: 'positive_reply',
            amount: 2,
            amountCents: 200,
            createdAt: new Date(Date.now() - 60_000),
            stripeSyncedAt: new Date(),
          }),
        },
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5200 }) },
        creditLedger: { create: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const r1 = await refundOutcome({ userId: 'u1', outcomeId: 'out_1' })
    expect(r1).toMatchObject({ ok: true, refundCents: 200, stripeAction: 'meter_adjustment' })
    expect(stripeMocks.meterAdjustmentsCreate).toHaveBeenCalledWith({
      event_name: 'booked_positive_reply',
      type: 'cancel',
      cancel: { identifier: 'out_1' },
    })

    // Over 24h
    vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
      id: 'u1', email: 'a@b.com', name: 'A', stripeCustomerId: 'cus_1',
    } as never)
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        outcome: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'out_2',
            type: 'meeting_verified',
            amount: 25,
            amountCents: 2500,
            createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
            stripeSyncedAt: new Date(),
          }),
        },
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 7700 }) },
        creditLedger: { create: vi.fn() },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const r2 = await refundOutcome({ userId: 'u1', outcomeId: 'out_2' })
    expect(r2).toMatchObject({ ok: true, refundCents: 2500, stripeAction: 'promotional_credit_grant' })
    expect(stripeMocks.creditGrantsCreate).toHaveBeenCalledTimes(1)
  })
})

describe('refund window', () => {
  it('only claims outcomes created inside the 7-day refund window', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 })
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = { outcome: { updateMany } }
      return (cb as (t: typeof tx) => unknown)(tx)
    })

    const before = Date.now()
    const res = await refundOutcome({ userId: 'u1', outcomeId: 'old_out' })
    expect(res).toEqual({ ok: false, reason: 'not_found_already_refunded_or_expired' })

    const where = updateMany.mock.calls[0][0].where
    expect(where.status).toBe('charged')
    const cutoff = (where.createdAt.gte as Date).getTime()
    expect(cutoff).toBeGreaterThanOrEqual(before - REFUND_WINDOW_MS)
    expect(cutoff).toBeLessThanOrEqual(Date.now() - REFUND_WINDOW_MS + 5)
  })
})

describe('Stripe & billing API routes', () => {
  it('checkout returns 401 when unauthenticated, 503 when disabled, 400 on bad pack, 200 on valid pack', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    const r401 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{}' }))
    expect(r401.status).toBe(401)

    process.env.STRIPE_SECRET_KEY = 'sk_disabled'
    const r503 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{"packCents":5000}' }))
    expect(r503.status).toBe(503)

    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_123'
    const r400 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{"packCents":123}' }))
    expect(r400.status).toBe(400)

    vi.mocked(prisma.user.findUniqueOrThrow).mockResolvedValue({
      id: 'user_test_123', email: 'test@example.com', name: 'Test User',
      stripeCustomerId: 'cus_123', stripeSubscriptionId: 'sub_123',
    } as never)
    stripeMocks.checkoutCreate.mockResolvedValueOnce({ id: 'cs_1', url: 'https://checkout.stripe.com/c/pay/cs_1' })

    const r200 = await postCheckout(new NextRequest('http://localhost/api/stripe/checkout', { method: 'POST', body: '{"packCents":10000}' }))
    expect(r200.status).toBe(200)
    expect(await r200.json()).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_1', sessionId: 'cs_1' })
  })

  it('webhook rejects missing/bad signature and deduplicates replayed Stripe events', async () => {
    const rMissing = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', { method: 'POST', body: '{}' }))
    expect(rMissing.status).toBe(400)

    stripeMocks.constructEvent.mockImplementationOnce(() => { throw new Error('Bad sig') })
    const rBad = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'bad' },
      body: '{}',
    }))
    expect(rBad.status).toBe(400)

    stripeMocks.constructEvent.mockReturnValueOnce({
      id: 'evt_dup',
      type: 'checkout.session.completed',
      data: { object: {} },
    })
    vi.mocked(prisma.stripeEvent.create).mockRejectedValueOnce({ code: 'P2002' } as never)

    const rDup = await postWebhook(new NextRequest('http://localhost/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'ok' },
      body: '{}',
    }))
    expect(rDup.status).toBe(200)
    expect(await rDup.json()).toEqual({ received: true, duplicate: true })
    expect(stripeMocks.creditGrantsCreate).not.toHaveBeenCalled()
  })

  it('balance and refund routes enforce auth', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await getBalance()).status).toBe(401)

    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await postRefund(new NextRequest('http://localhost/api/billing/refund', { method: 'POST', body: '{}' }))).status).toBe(401)
  })

  it('reconcile-billing cron requires CRON_SECRET and detects mismatches', async () => {
    const r401 = await getReconcile(new NextRequest('http://localhost/api/cron/reconcile-billing'))
    expect(r401.status).toBe(401)

    vi.mocked(prisma.outcome.findMany).mockResolvedValueOnce([])
    vi.mocked(prisma.user.findMany).mockResolvedValueOnce([
      { id: 'u1', email: 'a@b.com', creditBalanceCents: 100 },
    ] as never)
    vi.mocked(prisma.creditLedger.groupBy).mockResolvedValueOnce([
      { userId: 'u1', _sum: { amountCents: 50 } },
    ] as never)

    const r500 = await getReconcile(new NextRequest('http://localhost/api/cron/reconcile-billing', {
      headers: { authorization: 'Bearer cron_secret_123' },
    }))
    expect(r500.status).toBe(500)
  })

  it('verify-session credits wallet immediately on redirect without requiring webhook setup', async () => {
    stripeMocks.checkoutRetrieve.mockResolvedValueOnce({
      id: 'cs_test_demo_100',
      payment_status: 'paid',
      amount_total: 10000,
      customer: 'cus_123',
      metadata: { userId: 'user_test_123', kind: 'booked_credit_topup', packCents: '10000' },
    })
    stripeMocks.creditGrantsCreate.mockResolvedValueOnce({ id: 'cg_100' })
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (cb: unknown) => {
      const tx = {
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 10000 }) },
        creditLedger: { create: vi.fn().mockResolvedValue({ id: 'led_1' }) },
        bookedAgent: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      }
      return (cb as (t: typeof tx) => unknown)(tx)
    })
    vi.mocked(prisma.user.update).mockResolvedValueOnce({} as never)

    const res = await postVerifySession(
      new NextRequest('http://localhost/api/stripe/verify-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'cs_test_demo_100' }),
      }),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      verified: true,
      duplicate: false,
      amountCents: 10000,
      plan: 'growth',
    })
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user_test_123' },
      data: { plan: 'growth', bookedEnabled: true },
    })
  })
})
