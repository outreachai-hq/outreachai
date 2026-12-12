import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  chargeOutcome,
  recordTopUpFromCheckout,
  refundOutcome,
} from '@/lib/billing/credits'
import { reconcileAllBalances } from '@/lib/billing/meterSync'
import { POST as refundRoute } from '@/app/api/billing/refund/route'

const mockMeterAdjustmentCreate = vi.fn()
const mockGrantPromotionalCredits = vi.fn()

vi.mock('@/lib/billing/stripe', async () => {
  const actual = await vi.importActual<typeof import('@/lib/billing/stripe')>(
    '@/lib/billing/stripe',
  )
  return {
    ...actual,
    isStripeConfigured: vi.fn(() => true),
    ensureCustomer: vi.fn().mockResolvedValue('cus_test_123'),
    grantPromotionalRefundCredits: (...args: unknown[]) => mockGrantPromotionalCredits(...args),
    getStripe: vi.fn(() => ({
      billing: {
        meterEventAdjustments: {
          create: mockMeterAdjustmentCreate,
        },
      },
    })),
  }
})

describe('Booked outcome billing & ledger safety (lib/billing/*)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('chargeOutcome atomically debits cents and writes Outcome + CreditLedger', async () => {
    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => {
      const tx = {
        user: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({ creditBalanceCents: 4995 }),
        },
        outcome: {
          create: vi.fn().mockResolvedValue({ id: 'out_1' }),
        },
        creditLedger: {
          create: vi.fn().mockResolvedValue({ id: 'led_1' }),
        },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const res = await chargeOutcome('user_1', 'run_1', 'lead_researched')
    expect(res).toEqual({
      ok: true,
      outcomeId: 'out_1',
      balanceAfterCents: 4995,
    })
  })

  it('chargeOutcome returns insufficient without mutating Outcome when balance is too low', async () => {
    const outcomeCreate = vi.fn()
    vi.mocked(prisma.$transaction).mockImplementation(async (fn) => {
      const tx = {
        user: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
        outcome: { create: outcomeCreate },
        creditLedger: { create: vi.fn() },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const res = await chargeOutcome('user_1', 'run_1', 'meeting_verified')
    expect(res).toEqual({ ok: false, reason: 'insufficient' })
    expect(outcomeCreate).not.toHaveBeenCalled()
  })

  it('chargeOutcome treats Prisma P2002 unique (agentRunId, type) collision as idempotent success', async () => {
    vi.mocked(prisma.$transaction).mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    )

    const res = await chargeOutcome('user_1', 'run_1', 'positive_reply')
    expect(res).toEqual({ ok: true, duplicate: true })
  })

  it('recordTopUpFromCheckout is idempotent on duplicate Stripe webhook delivery and resumes out_of_credits agents', async () => {
    const agentUpdateMany = vi.fn().mockResolvedValue({ count: 1 })
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => {
      const tx = {
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5000 }) },
        creditLedger: { create: vi.fn().mockResolvedValue({ id: 'led_top_1' }) },
        bookedAgent: { updateMany: agentUpdateMany },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const first = await recordTopUpFromCheckout({
      userId: 'user_1',
      sessionId: 'cs_live_123',
      amountCents: 5000,
    })
    expect(first.ok).toBe(true)
    expect(first.duplicate).toBe(false)
    expect(agentUpdateMany).toHaveBeenCalledWith({
      where: { userId: 'user_1', status: 'out_of_credits' },
      data: { status: 'running' },
    })

    // Replay same checkout session -> P2002
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(
      Object.assign(new Error('Unique stripeCheckoutSessionId'), { code: 'P2002' }),
    )
    const replay = await recordTopUpFromCheckout({
      userId: 'user_1',
      sessionId: 'cs_live_123',
      amountCents: 5000,
    })
    expect(replay).toEqual({ ok: true, duplicate: true })
  })

  it('refundOutcome cancels Stripe meter event when <24h old and grants promotional credit when >24h old', async () => {
    // <24h old outcome
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000)
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => {
      const tx = {
        outcome: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'out_recent',
            type: 'positive_reply',
            amount: 2,
            amountCents: 200,
            createdAt: twoHoursAgo,
            stripeSyncedAt: new Date(),
          }),
        },
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 5200 }) },
        creditLedger: { create: vi.fn().mockResolvedValue({}) },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const recentRes = await refundOutcome({ userId: 'user_1', outcomeId: 'out_recent' })
    expect(recentRes.ok).toBe(true)
    if (recentRes.ok) {
      expect(recentRes.stripeAction).toBe('meter_adjustment')
    }
    expect(mockMeterAdjustmentCreate).toHaveBeenCalledTimes(1)

    // >24h old outcome (e.g. 3 days old)
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => {
      const tx = {
        outcome: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findUniqueOrThrow: vi.fn().mockResolvedValue({
            id: 'out_older',
            type: 'meeting_verified',
            amount: 25,
            amountCents: 2500,
            createdAt: threeDaysAgo,
            stripeSyncedAt: new Date(),
          }),
        },
        user: { update: vi.fn().mockResolvedValue({ creditBalanceCents: 7700 }) },
        creditLedger: { create: vi.fn().mockResolvedValue({}) },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const olderRes = await refundOutcome({ userId: 'user_1', outcomeId: 'out_older' })
    expect(olderRes.ok).toBe(true)
    if (olderRes.ok) {
      expect(olderRes.stripeAction).toBe('promotional_credit_grant')
    }
    expect(mockGrantPromotionalCredits).toHaveBeenCalledTimes(1)
  })

  it('POST /api/billing/refund enforces 7-day dispute window for non-admin customers', async () => {
    const nineDaysAgo = new Date(Date.now() - 9 * 24 * 60 * 60 * 1000)
    vi.mocked(prisma.outcome.findFirst).mockResolvedValue({
      id: 'out_expired',
      userId: 'user_test_123',
      status: 'charged',
      createdAt: nineDaysAgo,
    } as never)

    const req = new Request('http://localhost/api/billing/refund', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ outcomeId: 'out_expired' }),
    })
    const res = await refundRoute(req as never)
    expect(res.status).toBe(422)
  })

  it('reconcileAllBalances detects any drift between User.creditBalanceCents and CreditLedger sum', async () => {
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'u_clean', email: 'clean@test.io', creditBalanceCents: 4800 },
      { id: 'u_drift', email: 'drift@test.io', creditBalanceCents: 5000 },
    ] as never)
    vi.mocked(prisma.creditLedger.groupBy).mockResolvedValue([
      { userId: 'u_clean', _sum: { amountCents: 4800 } },
      { userId: 'u_drift', _sum: { amountCents: 4795 } },
    ] as never)

    const report = await reconcileAllBalances()
    expect(report.usersChecked).toBe(2)
    expect(report.mismatches).toEqual([
      {
        userId: 'u_drift',
        userBalanceCents: 5000,
        ledgerSumCents: 4795,
      },
    ])
  })
})
