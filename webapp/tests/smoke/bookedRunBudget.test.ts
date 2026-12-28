// The contacting step of Run Agent gets a short budget so its reply always beats
// Vercel's 60 s limit (one email can still take ~25 s after the last one starts).

import { describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const runAutoOutreachMock = vi.fn()
vi.mock('@/lib/booked/autoOutreach', () => ({
  runAutoOutreach: (...a: unknown[]) => runAutoOutreachMock(...a),
}))

import { prisma } from '@/lib/prisma'
import { PATCH } from '@/app/api/booked/agent/route'

describe('auto_outreach time budget', () => {
  it('stops starting new emails after 25 s', async () => {
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({ id: 'ag-1', userId: 'user_test_123' } as never)
    runAutoOutreachMock.mockResolvedValue({ more: false })
    const before = Date.now()
    const res = await PATCH(
      new NextRequest('https://outreachai.in/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'auto_outreach' }),
      }),
    )
    expect(res.status).toBe(200)
    const { deadlineMs } = runAutoOutreachMock.mock.calls[0][0] as { deadlineMs: number }
    expect(deadlineMs - before).toBeGreaterThan(20_000)
    expect(deadlineMs - before).toBeLessThanOrEqual(25_500)
  })
})
