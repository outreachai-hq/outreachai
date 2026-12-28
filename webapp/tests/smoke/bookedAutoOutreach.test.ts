import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const chargeMock = vi.fn()
const sendEmailMock = vi.fn()
const tickAgentMock = vi.fn()
const queueLinkedInMock = vi.fn()
const createBroadcastMock = vi.fn()
const phonesMock = vi.fn()

vi.mock('@/lib/billing', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/billing')>()),
  chargeOutcome: (...a: unknown[]) => chargeMock(...a),
  isStripeConfigured: () => false,
}))
vi.mock('@/lib/booked/runner', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/booked/runner')>()),
  sendAgentEmailForRun: (...a: unknown[]) => sendEmailMock(...a),
  tickAgent: (...a: unknown[]) => tickAgentMock(...a),
}))
const pollMock = vi.fn(async () => [] as unknown[])
vi.mock('@/lib/booked/replyPoller', () => ({
  pollAllConfiguredImapAccounts: (...a: unknown[]) => pollMock(...(a as [])),
}))
vi.mock('@/lib/linkedinQueue', () => ({
  queueLinkedInActions: (...a: unknown[]) => queueLinkedInMock(...a),
}))
vi.mock('@/lib/linkedinAutoReply', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/linkedinAutoReply')>()),
  ensureUserMeetingUrl: async () => ({ url: 'https://outreachai.in/meet/shaurya' }),
}))
vi.mock('@/lib/whatsapp', async () => {
  const phone = await import('@/lib/whatsapp/phone')
  return {
    ensureUserWaOrg: async () => ({ id: 'org-1' }),
    getAllPhonesMerged: (...a: unknown[]) => phonesMock(...a),
    getUserWaCountryCode: async () => '91',
    normalizeWhatsAppDigits: phone.normalizeWhatsAppDigits,
    waBroadcastService: { createBroadcast: (...a: unknown[]) => createBroadcastMock(...a) },
  }
})

import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { buildAgentWhatsAppTemplate, MAX_LINKEDIN_CONNECT_ATTEMPTS, runAutoOutreach } from '@/lib/booked/autoOutreach'
import { claimDueRuns, topUpAgentLeads } from '@/lib/booked/runner'
import { ONE_CLICK_DEFAULT_CONNECT_TEMPLATE } from '@/lib/linkedinAutopilotClient'
import { PATCH as patchAgent } from '@/app/api/booked/agent/route'
import { GET as listRuns } from '@/app/api/booked/runs/route'

function makeRun(id: string, over: Record<string, unknown> = {}, leadOver: Record<string, unknown> = {}) {
  return {
    id,
    agentId: 'ag-1',
    status: 'active',
    currentStep: 'draft',
    replyClass: null,
    meetingVerified: false,
    emailSubject: 'Quick idea',
    emailBody: 'Hi Priya, a short note about mutual fund data.',
    lastMessageId: null,
    error: null,
    lockedUntil: null,
    outcomes: [] as Array<{ type: string; status: string }>,
    agent: {
      id: 'ag-1',
      userId: 'user-1',
      emailAccountId: 'ea-1',
      timezone: 'Asia/Kolkata',
      companyAddress: null,
      offerBrief: 'We give fintech apps mutual fund data through one API. Teams launch in days.',
      user: { id: 'user-1', name: 'Shaurya' },
    },
    lead: {
      id: `lead_${id}`,
      firstName: 'Priya',
      lastName: 'Nair',
      email: `${id}@acme.com`,
      phone: null as string | null,
      company: 'Acme',
      headline: 'CTO',
      linkedinUrl: `https://www.linkedin.com/in/${id}`,
      ...leadOver,
    },
    ...over,
  }
}

const unlockedOutcome = [{ type: 'contact_unlocked', status: 'charged' }]

function wireDefaults() {
  chargeMock.mockResolvedValue({ ok: true, outcomeId: 'o1', chargedCents: 150, balanceAfterCents: 1000 })
  phonesMock.mockResolvedValue([{ wa_state: 'CONNECTED' }])
  createBroadcastMock.mockResolvedValue({ id: 'bc-1', totalRecipients: 1 })
  queueLinkedInMock.mockImplementation(async (o: { leadIds: string[] }) => ({
    queuedItems: o.leadIds.map((leadId) => ({ actionId: `a_${leadId}`, leadId })),
    skippedNoLinkedInUrl: 0,
    skippedAlreadyMessaged: 0,
    meetingUrl: null,
  }))
  sendEmailMock.mockResolvedValue({ sent: true, messageId: '<m@acme.com>', dbMessageId: 'em1' })
  vi.mocked(prisma.linkedInAction.findMany).mockResolvedValue([] as never)
  vi.mocked(prisma.wa_broadcast_recipient.findMany).mockResolvedValue([] as never)
  vi.mocked(prisma.emailAccount.count).mockResolvedValue(1 as never)
  vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([] as never)
  vi.mocked(prisma.agentRun.updateMany).mockResolvedValue({ count: 1 } as never)
  vi.mocked(prisma.agentRun.update).mockResolvedValue({} as never)
  vi.mocked(prisma.bookedAgent.update).mockResolvedValue({} as never)
  vi.mocked(prisma.agentEvent.create).mockResolvedValue({} as never)
  vi.mocked(prisma.contact.findFirst).mockResolvedValue(null as never)
  vi.mocked(prisma.contact.create).mockResolvedValue({} as never)
  vi.mocked(prisma.draftMessage.updateMany).mockResolvedValue({ count: 0 } as never)
  vi.mocked(prisma.conversation.upsert).mockResolvedValue({ id: 'conv1' } as never)
  vi.mocked(prisma.message.create).mockResolvedValue({} as never)
}

const opts = () => ({
  userId: 'user-1',
  agentId: 'ag-1',
  origin: 'https://outreachai.in',
  deadlineMs: Date.now() + 30_000,
})

describe('Run Now auto outreach (runAutoOutreach)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    wireDefaults()
  })

  it('unlocks every locked lead, then contacts each on every channel it has', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', {}, { phone: '9876543210' }),
      makeRun('r2'),
      makeRun('r3', { outcomes: unlockedOutcome }),
    ] as never)
    vi.mocked(prisma.wa_broadcast_recipient.findMany)
      .mockResolvedValueOnce([] as never) // nobody queued before
      .mockResolvedValueOnce([{ leadId: 'lead_r1' }] as never) // rows of the new broadcast

    const res = await runAutoOutreach(opts())

    // r3 was already unlocked: only r1 and r2 are charged.
    expect(chargeMock).toHaveBeenCalledTimes(2)
    expect(chargeMock).toHaveBeenCalledWith('user-1', 'r1', 'contact_unlocked')
    expect(res).toMatchObject({ unlocked: 2, unlockedCents: 300, lockedNoCredits: 0 })

    // WhatsApp only for the lead whose number we have, normalised with the country code.
    expect(createBroadcastMock).toHaveBeenCalledTimes(1)
    const bc = createBroadcastMock.mock.calls[0][0]
    expect(bc.manualPhones).toEqual([
      expect.objectContaining({ phone: '919876543210', leadId: 'lead_r1', firstName: 'Priya' }),
    ])
    expect(bc.minJitterSec).toBeGreaterThanOrEqual(20)
    expect(bc.templateBody).toContain('{{firstName}}')
    expect(bc.templateBody).toContain('https://outreachai.in/meet/shaurya')
    expect(res.whatsappQueued).toBe(1)
    expect(prisma.agentEvent.createMany).toHaveBeenCalledWith({
      data: [{ agentRunId: 'r1', type: 'whatsapp_queued', payload: { broadcastId: 'bc-1' } }],
    })

    // LinkedIn: connection requests, never DMs, for all three.
    expect(queueLinkedInMock).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'connection_request',
        messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
        leadIds: ['lead_r1', 'lead_r2', 'lead_r3'],
      }),
    )
    expect(res.linkedinQueued).toBe(3)

    // Email to all three, outside the send window.
    expect(sendEmailMock).toHaveBeenCalledTimes(3)
    expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: 'r1@acme.com', ignoreSendWindow: true }))
    expect(res.emailsSent).toBe(3)
    expect(res.more).toBe(false)
  })

  it('stops unlocking when credits run out and never contacts the leads it could not unlock', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([makeRun('r1'), makeRun('r2'), makeRun('r3')] as never)
    chargeMock
      .mockResolvedValueOnce({ ok: true, outcomeId: 'o1', chargedCents: 150, balanceAfterCents: 10 })
      .mockResolvedValueOnce({ ok: false, reason: 'insufficient' })

    const res = await runAutoOutreach(opts())

    expect(chargeMock).toHaveBeenCalledTimes(2) // no retry after the balance ran out
    expect(res).toMatchObject({ unlocked: 1, lockedNoCredits: 2 })
    expect(queueLinkedInMock.mock.calls[0][0].leadIds).toEqual(['lead_r1'])
    expect(sendEmailMock).toHaveBeenCalledTimes(1)
    expect(sendEmailMock).toHaveBeenCalledWith(expect.objectContaining({ to: 'r1@acme.com' }))
  })

  it('reports leads with a number when WhatsApp is not connected, instead of queueing', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', { outcomes: unlockedOutcome }, { phone: '+14155552671' }),
      makeRun('r2', { outcomes: unlockedOutcome }),
    ] as never)
    phonesMock.mockResolvedValue([{ wa_state: 'DISCONNECTED' }])

    const res = await runAutoOutreach(opts())

    expect(createBroadcastMock).not.toHaveBeenCalled()
    expect(res.whatsappNotConnected).toBe(1)
    expect(res.whatsappQueued).toBe(0)
  })

  it('never repeats a channel already used and leaves leads who replied alone', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', { outcomes: unlockedOutcome, currentStep: 'waiting_reply', lastMessageId: '<old@x>' }, { phone: '9876543210' }),
      makeRun('r2', { outcomes: unlockedOutcome, currentStep: 'reply_received' }, { phone: '9123456780' }),
    ] as never)
    vi.mocked(prisma.wa_broadcast_recipient.findMany).mockResolvedValueOnce([{ leadId: 'lead_r1' }] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([{ leadId: 'lead_r1' }] as never)

    const res = await runAutoOutreach(opts())

    expect(createBroadcastMock).not.toHaveBeenCalled()
    expect(queueLinkedInMock).not.toHaveBeenCalled()
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(res).toMatchObject({ whatsappQueued: 0, linkedinQueued: 0, emailsSent: 0, emailsLeft: 0 })
  })

  it('retries a LinkedIn connection request that failed in the browser, up to 3 tries', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', { outcomes: unlockedOutcome, lastMessageId: '<sent@x>' }), // 1 failed try → retry
      makeRun('r2', { outcomes: unlockedOutcome, lastMessageId: '<sent@x>' }), // 3 failed tries → give up
      makeRun('r3', { outcomes: unlockedOutcome, lastMessageId: '<sent@x>' }), // sent → never again
      makeRun('r4', { outcomes: unlockedOutcome, lastMessageId: '<sent@x>' }), // failed, then a pending retry
    ] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([
      { leadId: 'lead_r1', status: 'failed' },
      { leadId: 'lead_r2', status: 'failed' },
      { leadId: 'lead_r2', status: 'failed' },
      { leadId: 'lead_r2', status: 'failed' },
      { leadId: 'lead_r3', status: 'done' },
      { leadId: 'lead_r4', status: 'failed' },
      { leadId: 'lead_r4', status: 'pending' },
    ] as never)

    const res = await runAutoOutreach(opts())

    expect(MAX_LINKEDIN_CONNECT_ATTEMPTS).toBe(3)
    expect(queueLinkedInMock).toHaveBeenCalledTimes(1)
    expect(queueLinkedInMock.mock.calls[0][0].leadIds).toEqual(['lead_r1'])
    expect(res.linkedinQueued).toBe(1)
  })

  it('keeps emailing after one bad address but stops at a mailbox-level error', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', { outcomes: unlockedOutcome }, { linkedinUrl: null }),
      makeRun('r2', { outcomes: unlockedOutcome }, { linkedinUrl: null }),
      makeRun('r3', { outcomes: unlockedOutcome }, { linkedinUrl: null }),
    ] as never)
    sendEmailMock
      .mockRejectedValueOnce(new Error('550 mailbox unavailable'))
      .mockRejectedValueOnce(new Error('535 Authentication failed'))

    const res = await runAutoOutreach(opts())

    expect(sendEmailMock).toHaveBeenCalledTimes(2)
    expect(res.emailErrors).toEqual([
      'r1@acme.com: 550 mailbox unavailable',
      'r2@acme.com: 535 Authentication failed',
    ])
    expect(res.emailsLeft).toBe(1)
    // The claim is released when a send fails, so the next run can retry it.
    expect(prisma.agentRun.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { lockedUntil: null } })
  })

  it('asks to connect an email account instead of sending when none exists', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      makeRun('r1', { outcomes: unlockedOutcome }),
      makeRun('r2', { outcomes: unlockedOutcome }),
    ] as never)
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(0 as never)

    const res = await runAutoOutreach(opts())

    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(res).toMatchObject({ emailNeedsSetup: true, emailsLeft: 2 })
  })

  it('builds a short WhatsApp opener with an opt-out line and no stray template braces', () => {
    const text = buildAgentWhatsAppTemplate({
      senderName: 'Shaurya',
      offerBrief: `We give {fintech|wealth} apps mutual fund data. ${'More detail. '.repeat(40)}`,
      meetingUrl: 'https://outreachai.in/meet/s',
    })
    expect(text.startsWith('Hi {{firstName}}, this is Shaurya. We give fintech|wealth apps')).toBe(true)
    expect(text).toContain('https://outreachai.in/meet/s')
    expect(text).toContain('Reply STOP')
    expect(text.length).toBeLessThan(450)
  })
})

describe('Run Now API + runner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    wireDefaults()
    vi.mocked(auth).mockResolvedValue({ user: { id: 'user-1', email: 'u@x.com' } } as never)
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({
      id: 'ag-1',
      userId: 'user-1',
      status: 'paused',
      timezone: 'Asia/Kolkata',
      dailyNewLeads: 20,
    } as never)
  })

  const patch = (action: string) =>
    patchAgent(
      new NextRequest('https://outreachai.in/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }),
    )

  it('auto_outreach needs a signed-in user and returns the pass result', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await patch('auto_outreach')).status).toBe(401)

    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([makeRun('r1')] as never)
    const res = await patch('auto_outreach')
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.result).toMatchObject({ unlocked: 1, emailsSent: 1, linkedinQueued: 1, more: false })
    // Scoped to this user's agent.
    expect(vi.mocked(prisma.agentRun.findMany).mock.calls[0][0]?.where).toMatchObject({
      agentId: 'ag-1',
      agent: { userId: 'user-1' },
    })
  })

  it('run_now runs one manual pass, even for a paused agent', async () => {
    tickAgentMock.mockResolvedValue({ killed: false, researched: 2, runsProcessed: 0 })
    vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue({ id: 'ag-1', status: 'paused' } as never)
    const res = await patch('run_now')
    expect(res.status).toBe(200)
    // Research only: Run Agent unlocks and contacts the new leads itself right after.
    expect(tickAgentMock).toHaveBeenCalledWith('ag-1', expect.any(Number), { manual: true, researchOnly: true })
    // Research must end well before Vercel's 60 s limit.
    const deadline = tickAgentMock.mock.calls[0][1] as number
    expect(deadline - Date.now()).toBeLessThanOrEqual(42_000)
  })

  it('run_now still answers when checking replies hangs (capped at 8 s)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      tickAgentMock.mockResolvedValue({ killed: false, researched: 0, runsProcessed: 0 })
      vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue({ id: 'ag-1', status: 'paused' } as never)
      pollMock.mockReturnValueOnce(new Promise(() => {}))
      const pending = patch('run_now')
      await vi.advanceTimersByTimeAsync(8_000)
      const res = await pending
      expect(res.status).toBe(200)
      expect(tickAgentMock).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })


  it('a manual pass researches for a paused agent; the background tick does not', async () => {
    vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue({
      id: 'ag-1', userId: 'user-1', status: 'paused', monthlyBudgetCents: null, timezone: 'Asia/Kolkata',
      dailyNewLeads: 20, user: { creditBalanceCents: 5000, bookedEnabled: true },
    } as never)
    vi.mocked(prisma.agentRun.count).mockResolvedValue(20 as never) // today's target already met

    expect(await topUpAgentLeads('ag-1', Date.now() + 30_000)).toEqual({ researched: 0, skipped: 0 })
    expect(prisma.agentRun.count).not.toHaveBeenCalled()

    await topUpAgentLeads('ag-1', Date.now() + 30_000, { manual: true })
    expect(prisma.agentRun.count).toHaveBeenCalled()
  })

  it('claims due runs of a paused agent only for a manual pass', async () => {
    await claimDueRuns(25, 'ag-1')
    await claimDueRuns(25, 'ag-1', { manual: true })
    const sql = vi.mocked(prisma.$queryRaw).mock.calls.map((c) => (c[0] as unknown as string[]).join('?'))
    expect(sql[0]).toContain(`a.status = 'running'`)
    expect(sql[1]).not.toContain(`a.status = 'running'`)
    expect(sql[1]).toContain(`r."agentId" = ?`)
  })

  it('GET /api/booked/runs reports each lead’s email, WhatsApp and LinkedIn status', async () => {
    vi.mocked(prisma.agentRun.findMany).mockResolvedValueOnce([
      { ...makeRun('r1', { lastMessageId: '<m@x>' }), _count: { events: 3 } },
      { ...makeRun('r2'), _count: { events: 1 } },
    ] as never)
    vi.mocked(prisma.wa_broadcast_recipient.findMany).mockResolvedValueOnce([
      { leadId: 'lead_r1', status: 'pending' },
    ] as never)
    vi.mocked(prisma.agentEvent.findMany).mockResolvedValueOnce([{ agentRunId: 'r2' }] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([
      { leadId: 'lead_r1', status: 'done' },
      { leadId: 'lead_r2', status: 'picked_up' },
    ] as never)

    const res = await listRuns(new NextRequest('https://outreachai.in/api/booked/runs'))
    expect(res.status).toBe(200)
    const { runs } = await res.json()
    expect(runs[0].channels).toEqual({ email: true, whatsapp: 'queued', linkedin: 'sent' })
    expect(runs[1].channels).toEqual({ email: false, whatsapp: 'sent', linkedin: 'queued' })
  })
})

describe('WhatsApp broadcast recipients keep their lead', () => {
  it('stores the leadId passed with a manual phone', async () => {
    const { waBroadcastService } = await vi.importActual<typeof import('@/lib/whatsapp/broadcastService')>(
      '@/lib/whatsapp/broadcastService',
    )
    vi.mocked(prisma.wa_org.findUnique).mockResolvedValueOnce({ id: 'org-1' } as never)
    vi.mocked(prisma.wa_broadcast.create).mockImplementationOnce((async (a: unknown) => a) as never)

    await waBroadcastService.createBroadcast({
      userId: 'user-1',
      name: 'Agent',
      templateBody: 'Hi {{firstName}}',
      manualPhones: [{ phone: '919876543210', firstName: 'Priya', leadId: 'lead_r1' }],
    })

    const data = vi.mocked(prisma.wa_broadcast.create).mock.calls[0][0].data as {
      recipients: { create: Array<{ leadId: string | null; renderedMessage: string }> }
    }
    expect(data.recipients.create[0]).toMatchObject({ leadId: 'lead_r1', renderedMessage: 'Hi Priya' })
  })
})
