import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const tickAgentMock = vi.fn()
const pollImapMock = vi.fn()
const checkHealthMock = vi.fn()
const sendAgentEmailMock = vi.fn()

vi.mock('@/lib/booked/runner', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/booked/runner')>()
  return {
    ...actual,
    tickAgent: (...args: unknown[]) => tickAgentMock(...args),
    sendAgentEmailForRun: (...args: unknown[]) => sendAgentEmailMock(...args),
  }
})

vi.mock('@/lib/booked/replyPoller', () => ({
  pollAllConfiguredImapAccounts: (...args: unknown[]) => pollImapMock(...args),
}))

vi.mock('@/lib/booked/healthCheck', () => ({
  checkEmailAccountHealth: (...args: unknown[]) => checkHealthMock(...args),
}))

import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { GET as getAgent, POST as postAgent, PATCH as patchAgent } from '@/app/api/booked/agent/route'
import { POST as previewIcp } from '@/app/api/booked/preview-icp/route'
import { POST as postHealth } from '@/app/api/booked/health-check/route'
import { GET as listRuns } from '@/app/api/booked/runs/route'
import { GET as getRunDetail, POST as postRunAction } from '@/app/api/booked/runs/[id]/route'
import { POST as postBookedBlast } from '@/app/api/booked/blast/route'

describe('Phase 4 /api/booked/* API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      user: { id: 'user-1', email: 'akhilesh@demo.com', name: 'Akhilesh' },
    } as never)
  })

  it('enforces 401 auth across /api/booked routes', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await getAgent(new NextRequest('http://localhost/api/booked/agent'))).status).toBe(401)

    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect(
      (
        await postAgent(
          new NextRequest('http://localhost/api/booked/agent', { method: 'POST', body: '{}' }),
        )
      ).status,
    ).toBe(401)

    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect(
      (
        await previewIcp(
          new NextRequest('http://localhost/api/booked/preview-icp', { method: 'POST', body: '{}' }),
        )
      ).status,
    ).toBe(401)

    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await listRuns(new NextRequest('http://localhost/api/booked/runs'))).status).toBe(401)
  })

  it('GET /api/booked/agent returns balance, funnel counts, and outcomes', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      creditBalanceCents: 4500,
      bookedEnabled: true,
    } as never)
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({
      id: 'ag-1',
      userId: 'user-1',
      status: 'running',
      lastTickAt: new Date(Date.now() - 5 * 60_000),
    } as never)
    vi.mocked(prisma.draftMessage.count).mockResolvedValue(2 as never)
    vi.mocked(prisma.agentRun.groupBy).mockResolvedValue([
      { currentStep: 'waiting_reply', _count: { _all: 4 } },
      { currentStep: 'meeting_verified', _count: { _all: 1 } },
    ] as never)
    vi.mocked(prisma.outcome.findMany).mockResolvedValue([
      { id: 'o1', type: 'lead_researched', amountCents: 5, status: 'charged', agentRunId: 'r1' },
      { id: 'o2', type: 'meeting_verified', amountCents: 2500, status: 'charged', agentRunId: 'r1' },
    ] as never)

    const res = await getAgent(new NextRequest('http://localhost/api/booked/agent'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.balanceCents).toBe(4500)
    expect(json.pendingDraftsCount).toBe(2)
    expect(json.funnel.waiting_reply).toBe(4)
    expect(json.spendByType.meeting_verified).toBe(2500)
    expect(json.heartbeat.stale).toBe(false)
  })

  it('POST /api/booked/agent validates inputs, launches with 0 credits while payments are off, and saves config', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ creditBalanceCents: 0 } as never)
    const r402 = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'India',
          emailAccountId: 'ea-1',
          meetingPageId: 'mp-1',
          offerBrief: 'Automated webhook reconciliation built for fintech teams.',
          launch: true,
        }),
      }),
    )
    // PAYMENTS OFF: no credits needed
    // expect(r402.status).toBe(402)
    expect(r402.status).toBe(200)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({ creditBalanceCents: 5000 } as never)
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue(null as never)
    vi.mocked(prisma.bookedAgent.create).mockResolvedValue({
      id: 'ag-new',
      status: 'running',
      targetRole: 'CTO',
    } as never)

    const ok = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'India',
          emailAccountId: 'ea-1',
          meetingPageId: 'mp-1',
          offerBrief: 'Automated webhook reconciliation built for fintech teams.',
          launch: true,
        }),
      }),
    )
    expect(ok.status).toBe(200)

    // Free plan user requesting >50 daily leads is gated with 403 until Stripe Entitlement unlocks
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      creditBalanceCents: 5000,
      plan: 'free',
      activeEntitlements: [],
    } as never)
    const r403 = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'US',
          dailyNewLeads: 120,
        }),
      }),
    )
    // PAYMENTS OFF: Pro limits are open to everyone
    // expect(r403.status).toBe(403)
    expect(r403.status).toBe(200)

    // Pro user with booked_pro_scale_volume entitlement unlocks 120 daily leads
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      creditBalanceCents: 5000,
      plan: 'pro',
      activeEntitlements: ['booked_pro_scale_volume'],
    } as never)
    const rProOk = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'US',
          dailyNewLeads: 120,
        }),
      }),
    )
    expect(rProOk.status).toBe(200)
  })

  it('POST /api/booked/agent keeps the saved name and address when the form leaves them out', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ creditBalanceCents: 5000 } as never)
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({ id: 'ag-1', status: 'idle' } as never)
    vi.mocked(prisma.bookedAgent.update).mockResolvedValue({ id: 'ag-1' } as never)

    const res = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'India',
          offerBrief: 'We give fintech apps mutual fund data through one API.',
          timezone: 'Asia/Kolkata',
        }),
      }),
    )
    expect(res.status).toBe(200)
    const data = vi.mocked(prisma.bookedAgent.update).mock.calls.at(-1)?.[0].data as Record<string, unknown>
    expect(data).not.toHaveProperty('name')
    expect(data).not.toHaveProperty('companyAddress')
    expect(data.offerBrief).toBe('We give fintech apps mutual fund data through one API.')
  })

  it('POST /api/booked/agent asks in plain words for the company info before launching', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ creditBalanceCents: 5000 } as never)
    const res = await postAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: 'CTO',
          targetRegion: 'India',
          emailAccountId: 'ea-1',
          meetingPageId: 'mp-1',
          offerBrief: 'short',
          launch: true,
        }),
      }),
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/Tell us about your company or what you offer/)
  })

  it('PATCH /api/booked/agent supports pause, resume, and run_now', async () => {
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({
      id: 'ag-1',
      userId: 'user-1',
      emailAccountId: 'ea-1',
      meetingPageId: 'mp-1',
      status: 'paused',
    } as never)
    pollImapMock.mockResolvedValue([])
    tickAgentMock.mockResolvedValue({ killed: false, researched: 1, runsProcessed: 2 })
    vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue({ id: 'ag-1', status: 'paused' } as never)

    const res = await patchAgent(
      new NextRequest('http://localhost/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_now' }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.tick.researched).toBe(1)
  })

  it('checks email health, prevents cross-user run inspection (404), and handles manual retry', async () => {
    checkHealthMock.mockResolvedValue({ domain: 'demo.com', spf: true, dkim: true, dmarc: true })
    const hRes = await postHealth(
      new NextRequest('http://localhost/api/booked/health-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailAccountId: 'ea-1' }),
      }),
    )
    expect(hRes.status).toBe(200)

    vi.mocked(prisma.agentRun.findUnique).mockResolvedValueOnce({
      id: 'r-other',
      agent: { userId: 'other-user' },
    } as never)
    const r404 = await getRunDetail(new NextRequest('http://localhost/api/booked/runs/r-other'), {
      params: Promise.resolve({ id: 'r-other' }),
    })
    expect(r404.status).toBe(404)

    vi.mocked(prisma.agentRun.findUnique).mockResolvedValueOnce({
      id: 'r-mine',
      status: 'failed',
      currentStep: 'failed',
      emailBody: 'Hi Rahul',
      lastMessageId: '<run.r-mine.1@demo.com>',
      agent: { userId: 'user-1' },
      lead: { email: 'rahul@phonepe.com' },
    } as never)
    // Failed while sending the booking link -> retry must resume at booking, not resend the cold email.
    vi.mocked(prisma.agentEvent.findFirst).mockResolvedValueOnce({
      payload: { attempts: 4, error: 'SMTP down', failedStep: 'booking' },
    } as never)
    vi.mocked(prisma.agentRun.update).mockResolvedValue({} as never)
    vi.mocked(prisma.agentEvent.create).mockResolvedValue({} as never)

    const retry = await postRunAction(
      new NextRequest('http://localhost/api/booked/runs/r-mine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry' }),
      }),
      { params: Promise.resolve({ id: 'r-mine' }) },
    )
    expect(retry.status).toBe(200)
    expect(prisma.agentRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'r-mine' },
        data: expect.objectContaining({ status: 'active', currentStep: 'booking' }),
      }),
    )

    // Completed runs cannot be retried (would bypass billing / re-run finished work).
    vi.mocked(prisma.agentRun.findUnique).mockResolvedValueOnce({
      id: 'r-done',
      status: 'completed',
      currentStep: 'meeting_verified',
      agent: { userId: 'user-1' },
      lead: { email: 'rahul@phonepe.com' },
    } as never)
    const retryDone = await postRunAction(
      new NextRequest('http://localhost/api/booked/runs/r-done', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry' }),
      }),
      { params: Promise.resolve({ id: 'r-done' }) },
    )
    expect(retryDone.status).toBe(400)
  })

  it('POST /api/booked/blast sends direct emails + returns LinkedIn lead IDs in 1 click even when AI key is missing', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      {
        id: 'run_sridar',
        status: 'active',
        currentStep: 'draft',
        emailSubject: null,
        emailBody: null,
        error: '401 invalid x-api-key',
        agent: {
          id: 'ag-1',
          userId: 'user-1',
          emailAccountId: 'ea-1',
          timezone: 'Asia/Kolkata',
          companyAddress: 'Bengaluru',
          offerBrief: 'Automated fintech outreach',
          user: { id: 'user-1', name: 'Shaurya' },
        },
        lead: {
          id: 'lead_sridar',
          firstName: 'Sridar',
          lastName: 'Kannan',
          email: 'sridar.kannan@boharr.com',
          company: 'Boharr Fintech',
          headline: 'Founder',
          linkedinUrl: 'https://www.linkedin.com/in/sridar-kannan',
          linkedinAbout: null,
        },
      },
    ] as never)
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({
      id: 'mp-1',
      slug: 'shaurya-call',
      active: true,
    } as never)
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(1 as never)
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValueOnce([] as never)
    vi.mocked(prisma.agentRun.updateMany).mockResolvedValueOnce({ count: 1 } as never)
    sendAgentEmailMock.mockResolvedValueOnce({ sent: true, messageId: '<msg1@demo.com>', dbMessageId: 'em_1' })
    vi.mocked(prisma.agentRun.update).mockResolvedValue({} as never)
    vi.mocked(prisma.draftMessage.updateMany).mockResolvedValue({ count: 0 } as never)
    vi.mocked(prisma.agentEvent.create).mockResolvedValue({} as never)
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({ id: 'conv_email_1' } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({} as never)

    const res = await postBookedBlast(
      new NextRequest('https://outreachai.in/api/booked/blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channels: 'both' }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({
      ok: true,
      emailsSent: 1,
      emailsFailed: 0,
      linkedinLeadIds: ['lead_sridar'],
    })
    expect(sendAgentEmailMock).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'sridar.kannan@boharr.com',
        ignoreSendWindow: true,
      }),
    )
    // Goes through EMAIL_SENT: waiting_reply with the first follow-up days away, lock released.
    const stepUpdate = vi
      .mocked(prisma.agentRun.update)
      .mock.calls.map((c) => c[0] as { data: Record<string, unknown> })
      .find((c) => c.data.currentStep === 'waiting_reply')
    expect(stepUpdate?.data.lastMessageId).toBe('<msg1@demo.com>')
    expect(stepUpdate?.data.lockedUntil).toBeNull()
    expect((stepUpdate?.data.nextActionAt as Date).getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000)
  })

  it('POST /api/booked/blast never re-sends to a run that already emailed, and skips runs another process holds', async () => {
    const baseRun = (id: string, email: string) => ({
      id,
      status: 'failed',
      currentStep: 'failed',
      emailSubject: 'Hi',
      emailBody: 'Body text that is long enough',
      lastMessageId: null,
      error: null,
      agent: {
        id: 'ag-1', userId: 'user-1', emailAccountId: 'ea-1', timezone: 'Asia/Kolkata',
        companyAddress: null, offerBrief: 'x', user: { id: 'user-1', name: 'S' },
      },
      lead: { id: `lead_${id}`, firstName: 'A', lastName: null, email, company: null, headline: null, linkedinUrl: null },
    })
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      baseRun('run_emailed', 'a@x.com'),
      baseRun('run_locked', 'b@x.com'),
    ] as never)
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({ id: 'mp', slug: 's', active: true } as never)
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(1 as never)
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValueOnce([{ agentRunId: 'run_emailed' }] as never)
    vi.mocked(prisma.agentRun.updateMany).mockResolvedValueOnce({ count: 0 } as never) // claim lost

    const res = await postBookedBlast(
      new NextRequest('https://outreachai.in/api/booked/blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channels: 'email' }),
      }),
    )
    const json = await res.json()
    expect(json).toMatchObject({ emailsSent: 0, alreadyContacted: 1, remaining: 1 })
    expect(sendAgentEmailMock).not.toHaveBeenCalled()
    const where = vi.mocked(prisma.agentRun.findMany).mock.calls[0][0]?.where as Record<string, unknown>
    expect(where.status).toEqual({ in: ['active', 'failed'] })
  })
})
