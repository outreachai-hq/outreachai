// Run Agent must always answer before Vercel's 60 s limit: every slow outside call
// is capped, and the Run Now research pass doesn't also process old runs.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('nodemailer', () => ({
  default: { createTransport: vi.fn(() => ({ sendMail: vi.fn().mockResolvedValue({}) })) },
}))

import nodemailer from 'nodemailer'
import { prisma } from '@/lib/prisma'
import { withTimeout } from '@/lib/withTimeout'
import { tickAgent } from '@/lib/booked/runner'
import { sendViaAccount } from '@/lib/email/transport'

describe('withTimeout', () => {
  afterEach(() => vi.useRealTimers())

  it('returns the real value when it arrives in time', async () => {
    await expect(withTimeout(Promise.resolve('fast'), 1000, 'fallback')).resolves.toBe('fast')
  })

  it('gives up and returns the fallback when the call hangs', async () => {
    vi.useFakeTimers()
    const p = withTimeout(new Promise<string>(() => {}), 12_000, 'fallback')
    await vi.advanceTimersByTimeAsync(12_000)
    await expect(p).resolves.toBe('fallback')
  })

  it('still passes errors through', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 1000, 'x')).rejects.toThrow('boom')
  })
})

describe('tickAgent researchOnly (used by Run Agent)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.bookedAgent.update).mockResolvedValue({} as never)
    // No agent → research finds nothing; we only care what happens after it.
    vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue(null as never)
  })

  it('only researches: does not claim or process old runs', async () => {
    const res = await tickAgent('ag-1', Date.now() + 42_000, { manual: true, researchOnly: true })
    expect(res).toEqual({ killed: false, researched: 0, runsProcessed: 0 })
    expect(prisma.$queryRaw).not.toHaveBeenCalled() // claimDueRuns
  })

  it('the background tick still processes due runs', async () => {
    await tickAgent('ag-1', Date.now() + 42_000)
    expect(prisma.$queryRaw).toHaveBeenCalled()
  })
})

describe('SMTP sending fails fast instead of hanging', () => {
  it('sets connection, greeting and socket timeouts', async () => {
    await sendViaAccount(
      {
        id: 'ea-1', provider: 'smtp', name: 'Me', email: 'me@x.com',
        smtpHost: 'smtp.x.com', smtpPort: 587, smtpUser: 'me', smtpPass: null,
      } as never,
      { to: 'lead@acme.com', subject: 'Hi', html: '<p>Hi</p>' } as never,
    )
    const opts = vi.mocked(nodemailer.createTransport).mock.calls.at(-1)?.[0] as Record<string, number>
    expect(opts.connectionTimeout).toBeLessThanOrEqual(10_000)
    expect(opts.greetingTimeout).toBeLessThanOrEqual(10_000)
    expect(opts.socketTimeout).toBeLessThanOrEqual(20_000)
  })
})
