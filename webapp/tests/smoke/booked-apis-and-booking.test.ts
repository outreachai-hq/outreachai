import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import { POST as bookMeetingRoute } from '@/app/api/meetings/[slug]/book/route'
import { resetBookingRateLimiterForTests } from '@/lib/booked/bookingRateLimit'
import { createBookingRunToken } from '@/lib/booked/tokens'
import { handleBookedSesComplaint } from '@/lib/booked/sesFeedback'
import { DELETE as deleteAccountRoute } from '@/app/api/settings/account/route'

vi.mock('@/lib/email/bookingEmails', () => ({
  sendBookingEmails: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/workflowEngine', () => ({
  runWorkflowsForEvent: vi.fn().mockResolvedValue(undefined),
}))

describe('Public meeting booking attribution, overlap guard & rate limit', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetBookingRateLimiterForTests()
  })

  it('rejects overlapping confirmed slots with 409 inside serializable check', async () => {
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValue({
      id: 'mp_1',
      userId: 'user_1',
      slug: 'arjun',
      title: 'Intro Call',
      duration: 30,
      timezone: 'UTC',
      active: true,
      availability: {
        mon: [['09:00', '17:00']],
        tue: [['09:00', '17:00']],
        wed: [['09:00', '17:00']],
        thu: [['09:00', '17:00']],
        fri: [['09:00', '17:00']],
      },
    } as never)

    // Pick a future Monday at 10:00 UTC
    const futureMonday = new Date()
    futureMonday.setUTCDate(futureMonday.getUTCDate() + ((8 - futureMonday.getUTCDay()) % 7 || 7))
    futureMonday.setUTCHours(10, 0, 0, 0)

    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => {
      const tx = {
        booking: {
          findFirst: vi.fn().mockResolvedValue({ id: 'existing_booking' }),
          create: vi.fn(),
        },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const req = new Request('http://localhost/api/meetings/arjun/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({
        startAt: futureMonday.toISOString(),
        guestName: 'Priya Sharma',
        guestEmail: 'priya@acme.io',
      }),
    })

    const res = await bookMeetingRoute(req as never, { params: Promise.resolve({ slug: 'arjun' }) })
    expect(res.status).toBe(409)
  })

  it('links signed ?r={token} booking to AgentRun and transitions run to meeting_proposed', async () => {
    const runToken = createBookingRunToken('run_abc')

    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValue({
      id: 'mp_1',
      userId: 'user_1',
      slug: 'arjun',
      title: 'Intro Call',
      duration: 30,
      timezone: 'UTC',
      active: true,
      availability: {
        mon: [['09:00', '17:00']],
        tue: [['09:00', '17:00']],
        wed: [['09:00', '17:00']],
        thu: [['09:00', '17:00']],
        fri: [['09:00', '17:00']],
      },
    } as never)

    vi.mocked(prisma.agentRun.findFirst).mockResolvedValue({
      id: 'run_abc',
      status: 'active',
      currentStep: 'meeting_proposed',
      nextActionAt: null,
      attempts: 0,
      followUpsSent: 0,
      rebuttalsSent: 0,
      lastMessageId: null,
      bookingId: null,
      dealId: null,
      emailSubject: null,
      emailBody: null,
      replyBody: null,
      replyClass: 'interested',
      meetingTime: null,
      meetingVerified: false,
      completedAt: null,
      error: null,
      lead: { email: 'priya@acme.io', company: 'Acme' },
    } as never)

    vi.mocked(prisma.$transaction).mockImplementation(async (arg) => {
      if (typeof arg === 'function') {
        const tx = {
          booking: {
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({
              id: 'bk_new',
              startAt: new Date('2027-01-04T10:00:00Z'),
              endAt: new Date('2027-01-04T10:30:00Z'),
            }),
          },
          agentRun: { update: vi.fn().mockResolvedValue({}) },
          agentEvent: { create: vi.fn().mockResolvedValue({}) },
        }
        return (arg as (client: unknown) => Promise<unknown>)(tx)
      }
      return []
    })

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      email: 'arjun@outreachai.in',
      name: 'Arjun',
    } as never)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.pipeline.findFirst).mockResolvedValue({
      id: 'pipe_1',
      stages: [
        { id: 'st_booked', name: 'Meeting booked', position: 1, probability: 50 },
        { id: 'st_held', name: 'Meeting held', position: 2, probability: 70 },
      ],
    } as never)
    vi.mocked(prisma.deal.create).mockResolvedValue({ id: 'deal_new' } as never)

    const futureMonday = new Date()
    futureMonday.setUTCDate(futureMonday.getUTCDate() + ((8 - futureMonday.getUTCDay()) % 7 || 7))
    futureMonday.setUTCHours(10, 0, 0, 0)

    const req = new Request('http://localhost/api/meetings/arjun/book', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.11' },
      body: JSON.stringify({
        startAt: futureMonday.toISOString(),
        guestName: 'Priya Sharma',
        guestEmail: 'priya@acme.io',
        runToken,
      }),
    })

    const res = await bookMeetingRoute(req as never, { params: Promise.resolve({ slug: 'arjun' }) })
    expect(res.status).toBe(200)
    expect(vi.mocked(prisma.deal.create)).toHaveBeenCalled()
  })
})

describe('Phase 5 deliverability complaint auto-pause & GDPR account deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('handleBookedSesComplaint pauses any running BookedAgent for the affected sender', async () => {
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([
      { id: 'em_1', userId: 'user_sender_1', agentRunId: 'run_1' },
    ] as never)
    vi.mocked(prisma.agentRun.findMany).mockResolvedValue([
      { id: 'run_1', currentStep: 'waiting_reply', agent: { userId: 'user_sender_1' } },
    ] as never)
    vi.mocked(prisma.$transaction).mockResolvedValue([] as never)
    vi.mocked(prisma.bookedAgent.updateMany).mockResolvedValue({ count: 1 } as never)

    await handleBookedSesComplaint({ recipientEmail: 'angry@prospect.com' })

    expect(vi.mocked(prisma.bookedAgent.updateMany)).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: { in: ['user_sender_1'] }, status: 'running' },
        data: expect.objectContaining({ status: 'paused' }),
      }),
    )
  })

  it('DELETE /api/settings/account requires "DELETE" confirmation and removes user cleanly', async () => {
    const badReq = new Request('http://localhost/api/settings/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'nope' }),
    })
    const badRes = await deleteAccountRoute(badReq as never)
    expect(badRes.status).toBe(400)

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user_test_123',
      stripeSubscriptionId: null,
    } as never)

    const userDelete = vi.fn().mockResolvedValue({})
    vi.mocked(prisma.$transaction).mockImplementationOnce(async (fn) => {
      const tx = {
        marketingCampaignSend: { deleteMany: vi.fn() },
        marketingCampaign: { deleteMany: vi.fn() },
        campaign: { deleteMany: vi.fn() },
        dealActivity: { deleteMany: vi.fn() },
        deal: { deleteMany: vi.fn() },
        workspaceInvite: { updateMany: vi.fn(), deleteMany: vi.fn() },
        workspaceMember: { deleteMany: vi.fn() },
        workspace: { deleteMany: vi.fn() },
        user: { delete: userDelete },
      }
      return (fn as (client: unknown) => Promise<unknown>)(tx)
    })

    const okReq = new Request('http://localhost/api/settings/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    })
    const okRes = await deleteAccountRoute(okReq as never)
    expect(okRes.status).toBe(200)
    expect(userDelete).toHaveBeenCalledWith({ where: { id: 'user_test_123' } })
  })
})
