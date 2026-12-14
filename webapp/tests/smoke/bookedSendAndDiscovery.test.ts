import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const searchExaMock = vi.fn()
const enrichMock = vi.fn()
const chargeMock = vi.fn()
const sendViaAccountMock = vi.fn()

vi.mock('@/lib/mcporter', () => ({
  searchExaForLeads: (...a: unknown[]) => searchExaMock(...a),
  extractProfileFromSnippet: () => ({ headline: 'Founder', location: 'India', about: '', company: 'Acme' }),
}))
vi.mock('@/lib/freeEnrichment', () => ({ enrichLeadFree: (...a: unknown[]) => enrichMock(...a) }))
vi.mock('@/lib/linkedinScoring', () => ({ scoreLeadAgainstICP: () => ({ totalScore: 90 }) }))
vi.mock('@/lib/billing', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/billing')>()),
  chargeOutcome: (...a: unknown[]) => chargeMock(...a),
}))
vi.mock('@/lib/email/transport', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/email/transport')>()),
  sendViaAccount: (...a: unknown[]) => sendViaAccountMock(...a),
}))

import { prisma } from '@/lib/prisma'
import { topUpAgentLeads } from '@/lib/booked/runner'
import { pickSenderForCampaign } from '@/lib/senderRotation'
import { POST as sendEmail } from '@/app/api/email/send/route'
import { GET as listMessages } from '@/app/api/email/messages/route'
import { PATCH as patchAgent } from '@/app/api/booked/agent/route'

const agentRow = {
  id: 'ag-1', userId: 'user_test_123', status: 'running', monthlyBudgetCents: null, timezone: 'Asia/Kolkata',
  dailyNewLeads: 20, minScore: 55, targetRole: 'Founder', targetRegion: 'India', targetKeywords: [],
  user: { creditBalanceCents: 10_000, bookedEnabled: true },
}

// Every Exa call returns 4 new profiles (unique per query), each with a verified email.
function wireDiscovery() {
  let n = 0
  searchExaMock.mockImplementation(async (q: string) =>
    Array.from({ length: 4 }, () => {
      n++
      return { url: `https://www.linkedin.com/in/p${n}`, title: `Person${n} Lastname - Founder`, snippet: `q=${q}` }
    }),
  )
  enrichMock.mockImplementation(async (p: { fullName: string }) => ({
    email: `${p.fullName.split(' ')[0].toLowerCase()}@acme.com`, isPredicted: false, phone: null,
    allEmailsFound: [], allPhonesFound: [], source: 'website', confidence: 'high',
  }))
  chargeMock.mockResolvedValue({ ok: true })
  vi.mocked(prisma.bookedAgent.findUnique).mockResolvedValue(agentRow as never)
  vi.mocked(prisma.leadList.findFirst).mockResolvedValue({ id: 'list-1' } as never)
  vi.mocked(prisma.lead.findFirst).mockResolvedValue(null as never)
  vi.mocked(prisma.lead.create).mockImplementation((async (a: { data: { email: string } }) => ({ id: `lead-${a.data.email}` })) as never)
  vi.mocked(prisma.agentRun.create).mockImplementation((async () => ({ id: `run-${Math.random()}` })) as never)
  vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([] as never)
  vi.mocked(prisma.emailMessage.findFirst).mockResolvedValue(null as never)
  vi.mocked(prisma.bookedAgent.update).mockResolvedValue({} as never)
  vi.mocked(prisma.agentEvent.create).mockResolvedValue({} as never)
}

describe('Booked lead discovery (topUpAgentLeads)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.agentRun.count).mockResolvedValue(0 as never)
    vi.mocked(prisma.agentRun.findMany).mockResolvedValue([] as never)
  })

  it('reaches the daily target of 20 by searching past the first 4 queries', async () => {
    wireDiscovery()
    const r = await topUpAgentLeads('ag-1', Date.now() + 60_000)
    expect(r.researched).toBe(20)
    expect(chargeMock).toHaveBeenCalledTimes(20)
    // 4 profiles per query: the old fixed 4-query search capped out at 16 leads
    expect(searchExaMock.mock.calls.length).toBeGreaterThanOrEqual(5)
  })

  it('enriches candidates in parallel instead of one by one', async () => {
    wireDiscovery()
    let inFlight = 0
    let peak = 0
    enrichMock.mockImplementation(async (p: { fullName: string }) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((res) => setTimeout(res, 5))
      inFlight--
      return { email: `${p.fullName.split(' ')[0].toLowerCase()}@acme.com`, isPredicted: false, phone: null, allEmailsFound: [], allPhonesFound: [] }
    })
    await topUpAgentLeads('ag-1', Date.now() + 60_000)
    expect(peak).toBeGreaterThan(1)
  })

  it('starts from a different query once leads exist, so later ticks find new people', async () => {
    wireDiscovery()
    vi.mocked(prisma.agentRun.findMany).mockResolvedValue(
      Array.from({ length: 3 }, (_, i) => ({ leadId: `l${i}`, lead: { linkedinUrl: null, email: null } })) as never,
    )
    vi.mocked(prisma.agentRun.count).mockResolvedValue(19 as never) // 1 left today
    await topUpAgentLeads('ag-1', Date.now() + 60_000)
    const firstQuery = searchExaMock.mock.calls[0][0] as string
    expect(firstQuery).not.toBe('Founder India') // offset 3 → a city shard, not the bare base query
  })

  it('never charges for leads without a verified email', async () => {
    wireDiscovery()
    enrichMock.mockResolvedValue({ email: 'guess@acme.com', isPredicted: true })
    const r = await topUpAgentLeads('ag-1', Date.now() + 60_000)
    expect(r.researched).toBe(0)
    expect(chargeMock).not.toHaveBeenCalled()
  })
})

describe('1-Click relay mailboxes can send everywhere', () => {
  beforeEach(() => vi.clearAllMocks())

  it('campaign sender rotation treats provider "resend" as an eligible sender', async () => {
    vi.mocked(prisma.campaign.findUnique).mockResolvedValue({ emailAccountIds: ['ea-r'], dailyEmailLimit: 50, timezone: 'UTC' } as never)
    vi.mocked(prisma.emailAccount.findMany).mockResolvedValue([] as never)
    await pickSenderForCampaign({ userId: 'u1', campaignId: 'c1' })
    const where = (vi.mocked(prisma.emailAccount.findMany).mock.calls[0][0] as { where: { OR: unknown[] } }).where
    expect(where.OR).toContainEqual({ provider: 'resend' })
  })

  it('Email Outreach send works for a 1-Click relay mailbox (no SMTP host)', async () => {
    vi.mocked(prisma.emailMessage.count).mockResolvedValue(0 as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({
      id: 'ea-r', provider: 'resend', name: 'Me', email: 'me@x.com', smtpHost: null, smtpUser: null, smtpPass: null,
    } as never)
    vi.mocked(prisma.emailMessage.create).mockResolvedValue({ id: 'm1', trackingId: 't1' } as never)
    sendViaAccountMock.mockResolvedValue({})
    const res = await sendEmail(new NextRequest('http://localhost/api/email/send', {
      method: 'POST',
      body: JSON.stringify({ emailAccountId: 'ea-r', to: 'lead@y.com', subject: 'Hi', bodyText: 'Hello' }),
    }))
    expect(res.status).toBe(201)
    expect(sendViaAccountMock).toHaveBeenCalledWith(expect.objectContaining({ provider: 'resend' }), expect.objectContaining({ to: 'lead@y.com' }))
  })

  it('Email Outreach send still rejects a half-configured SMTP mailbox', async () => {
    vi.mocked(prisma.emailMessage.count).mockResolvedValue(0 as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({ id: 'ea-s', provider: 'smtp', smtpHost: null } as never)
    const res = await sendEmail(new NextRequest('http://localhost/api/email/send', {
      method: 'POST',
      body: JSON.stringify({ emailAccountId: 'ea-s', to: 'lead@y.com', subject: 'Hi', bodyText: 'Hello' }),
    }))
    expect(res.status).toBe(400)
    expect(sendViaAccountMock).not.toHaveBeenCalled()
  })

  it('Email Outreach stats count every message, not just the latest 100, and tag Booked sends', async () => {
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([
      { id: 'm1', to: 'a@x.com', subject: 's', status: 'sent', sentAt: new Date(), openedAt: null, repliedAt: null, agentRunId: 'run-1' },
    ] as never)
    vi.mocked(prisma.emailMessage.groupBy).mockResolvedValue([
      { status: 'sent', _count: { _all: 240 } },
      { status: 'opened', _count: { _all: 30 } },
      { status: 'replied', _count: { _all: 5 } },
    ] as never)
    const json = await (await listMessages(new NextRequest('http://localhost/api/email/messages'))).json()
    expect(json.stats).toEqual({ sent: 275, opened: 35, replied: 5, bounced: 0 })
    expect(json.messages[0].source).toBe('booked')
  })
})

describe('Booked agent sending mailbox', () => {
  beforeEach(() => vi.clearAllMocks())
  const patch = (body: unknown) =>
    patchAgent(new NextRequest('http://localhost/api/booked/agent', { method: 'PATCH', body: JSON.stringify(body) }))

  it('switches the agent to another of the user\'s mailboxes', async () => {
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({ id: 'ag-1', userId: 'user_test_123' } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({ id: 'ea-new' } as never)
    vi.mocked(prisma.bookedAgent.update).mockResolvedValue({ id: 'ag-1', emailAccountId: 'ea-new' } as never)
    const res = await patch({ action: 'set_sender', emailAccountId: 'ea-new' })
    expect(res.status).toBe(200)
    expect(prisma.bookedAgent.update).toHaveBeenCalledWith({ where: { id: 'ag-1' }, data: { emailAccountId: 'ea-new' } })
  })

  it('refuses a mailbox that is not the user\'s', async () => {
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({ id: 'ag-1', userId: 'user_test_123' } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue(null as never)
    const res = await patch({ action: 'set_sender', emailAccountId: 'someone-elses' })
    expect(res.status).toBe(400)
    expect(prisma.bookedAgent.update).not.toHaveBeenCalled()
  })
})
