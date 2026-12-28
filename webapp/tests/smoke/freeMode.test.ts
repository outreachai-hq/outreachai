import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  outcome: { create: vi.fn(), updateMany: vi.fn() },
  user: { update: vi.fn(), updateMany: vi.fn() },
  creditLedger: { create: vi.fn() },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))

import {
  BOOKED_ENTITLEMENTS,
  chargeOutcome,
  getMaxDailyLeadsForUser,
  hasEntitlement,
  refundOutcome,
  syncPendingMeterEvents,
} from '@/lib/billing'
import { applyContactEscrowToLead } from '@/lib/booked/contactEscrow'
import { POST as checkout } from '@/app/api/stripe/checkout/route'
import { POST as webhook } from '@/app/api/stripe/webhook/route'

describe('free mode (payments are turned off)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('records an outcome at $0 without touching the wallet, already marked as synced', async () => {
    db.outcome.create.mockResolvedValue({ id: 'o1' })
    expect(await chargeOutcome('u1', 'r1', 'contact_unlocked')).toEqual({
      ok: true, outcomeId: 'o1', chargedCents: 0, balanceAfterCents: null,
    })
    const { data } = db.outcome.create.mock.calls[0][0]
    expect(data).toMatchObject({ amount: 0, amountCents: 0, status: 'charged' })
    // Otherwise turning payments back on would bill people for their free usage.
    expect(data.stripeSyncedAt).toBeInstanceOf(Date)
    expect(db.user.update).not.toHaveBeenCalled()
    expect(db.user.updateMany).not.toHaveBeenCalled()
    expect(db.creditLedger.create).not.toHaveBeenCalled()
  })

  it('treats a repeated outcome as a duplicate and passes other errors on', async () => {
    db.outcome.create.mockRejectedValueOnce({ code: 'P2002' })
    expect(await chargeOutcome('u1', 'r1', 'lead_researched')).toEqual({ ok: true, duplicate: true })
    db.outcome.create.mockRejectedValueOnce(new Error('db down'))
    await expect(chargeOutcome('u1', 'r1', 'lead_researched')).rejects.toThrow('db down')
  })

  it('a no-show reverses the outcome for its owner only, with no money moved', async () => {
    db.outcome.updateMany.mockResolvedValueOnce({ count: 1 })
    expect(await refundOutcome({ userId: 'u1', outcomeId: 'o1' })).toMatchObject({ ok: true, refundCents: 0 })
    expect(db.outcome.updateMany.mock.calls[0][0].where).toMatchObject({ id: 'o1', userId: 'u1' })
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it('opens Pro features and shows contact details to everyone', () => {
    expect(hasEntitlement({ plan: 'free' }, BOOKED_ENTITLEMENTS.autopilot.lookupKey)).toBe(true)
    expect(getMaxDailyLeadsForUser({ plan: 'free' })).toBe(200)
    const lead = { firstName: 'Priya', lastName: 'Nair', email: 'p@x.io', company: 'X' }
    expect(applyContactEscrowToLead(lead, false)).toEqual(lead)
  })

  it('never sends usage to Stripe and closes checkout', async () => {
    expect(await syncPendingMeterEvents()).toMatchObject({ skipped: true, synced: 0 })
    expect((await checkout()).status).toBe(503)
    expect((await webhook()).status).toBe(200)
  })
})
