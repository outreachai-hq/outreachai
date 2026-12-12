import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const captureMessageMock = vi.fn()
vi.mock('@sentry/nextjs', () => ({
  captureMessage: (...args: unknown[]) => captureMessageMock(...args),
  captureException: vi.fn(),
}))

const resolveTxtMock = vi.fn()
vi.mock('dns', () => ({
  default: { promises: { resolveTxt: (...args: unknown[]) => resolveTxtMock(...args) } },
  promises: { resolveTxt: (...args: unknown[]) => resolveTxtMock(...args) },
}))

import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { checkRateLimit, clearRateLimitsForTest, getClientIp } from '@/lib/rateLimit'
import { runMcporter } from '@/lib/mcporter'
import { checkStaleBookedHeartbeats } from '@/lib/booked/runner'
import { POST as postAgent } from '@/app/api/booked/agent/route'
import { POST as bookMeetingPost } from '@/app/api/meetings/[slug]/book/route'
import { DELETE as deleteAccount } from '@/app/api/settings/profile/route'

describe('Phase 5 production hardening, rate limits, deliverability gates & GDPR deletion', () => {
  const prevStrict = process.env.BOOKED_STRICT_DELIVERABILITY

  beforeEach(() => {
    vi.clearAllMocks()
    clearRateLimitsForTest()
    vi.mocked(auth).mockResolvedValue({
      user: { id: 'user-1', email: 'akhilesh@demo.com', name: 'Akhilesh' },
    } as never)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    process.env.BOOKED_STRICT_DELIVERABILITY = prevStrict
  })

  it('enforces public booking rate limits (429 after 10 requests per IP)', async () => {
    expect(getClientIp(new Headers({ 'x-forwarded-for': '203.0.113.5, 10.0.0.1' }))).toBe(
      '203.0.113.5',
    )

    for (let i = 0; i < 10; i++) {
      expect(checkRateLimit('test:ip', 10, 60_000).allowed).toBe(true)
    }
    expect(checkRateLimit('test:ip', 10, 60_000).allowed).toBe(false)

    // Public booking endpoint hits 429 on 11th request from same IP
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValue(null as never)
    for (let i = 0; i < 10; i++) {
      await bookMeetingPost(
        new NextRequest('http://localhost/api/meetings/demo/book', {
          method: 'POST',
          headers: { 'x-forwarded-for': '198.51.100.42' },
          body: '{}',
        }),
        { params: Promise.resolve({ slug: 'demo' }) },
      )
    }
    const r429 = await bookMeetingPost(
      new NextRequest('http://localhost/api/meetings/demo/book', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.42' },
        body: '{}',
      }),
      { params: Promise.resolve({ slug: 'demo' }) },
    )
    expect(r429.status).toBe(429)
  })

  it('blocks local mcporter CLI in production runtime', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    await expect(runMcporter('mcporter call linkedin.search_people')).rejects.toThrow(
      /disabled in production/i,
    )
  })

  it('reports stale running Booked agent heartbeats (>20 min) to Sentry', async () => {
    vi.mocked(prisma.bookedAgent.findMany).mockResolvedValueOnce([
      {
        id: 'ag-stale-1',
        userId: 'u1',
        name: 'Stale Agent',
        lastTickAt: new Date(Date.now() - 25 * 60_000),
      },
    ] as never)

    const count = await checkStaleBookedHeartbeats()
    expect(count).toBe(1)
    expect(captureMessageMock).toHaveBeenCalledWith(
      expect.stringContaining('Stale Agent'),
      'warning',
    )
  })

  it('enforces strict DNS & warmup gate when BOOKED_STRICT_DELIVERABILITY=true', async () => {
    process.env.BOOKED_STRICT_DELIVERABILITY = 'true'
    resolveTxtMock.mockResolvedValue([])
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ creditBalanceCents: 5000 } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({
      id: 'ea-1',
      userId: 'user-1',
      email: 'founder@unverified-domain.test',
      provider: 'smtp',
      smtpHost: 'smtp.example.com',
      smtpUser: 'u',
      smtpPass: 'p',
      imapHost: 'imap.example.com',
      createdAt: new Date(), // 0 days old
      warmupAccount: null,
    } as never)

    const blocked = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'India',
          emailAccountId: 'ea-1',
          meetingPageId: 'mp-1',
          offerBrief: 'Automated payment webhook reconciliation built for fintech teams.',
          launch: true,
        }),
      }),
    )
    expect(blocked.status).toBe(400)
    const json = await blocked.json()
    expect(json.error).toContain('Deliverability prerequisites not met')
  })

  it('authenticates and permanently deletes user account on DELETE /api/settings/profile', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await deleteAccount()).status).toBe(401)

    vi.mocked(prisma.user.delete).mockResolvedValueOnce({ id: 'user-1' } as never)
    const ok = await deleteAccount()
    expect(ok.status).toBe(200)
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'user-1' } })
  })
})
