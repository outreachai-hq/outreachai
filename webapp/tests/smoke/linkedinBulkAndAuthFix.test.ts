import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import {
  extractLinkedInProfileId,
  handleLinkedInInboundReplies,
  renderLinkedInTemplate,
} from '@/lib/linkedinAutoReply'
import { POST as bulkLinkedInRoute } from '@/app/api/linkedin-actions/bulk/route'
import { GET as linkedInActionsStatusRoute } from '@/app/api/linkedin-actions/status/route'
import { PATCH as patchLinkedInActionRoute } from '@/app/api/linkedin-actions/[id]/route'
import { POST as quickConnectLinkedInRoute } from '@/app/api/linkedin-accounts/route'
import { ONE_CLICK_DEFAULT_DM_TEMPLATE } from '@/lib/linkedinAutopilotClient'

vi.mock('@/lib/ai', () => ({
  getAvailableProviders: vi.fn().mockResolvedValue(['gemini']),
  generateText: vi.fn().mockResolvedValue(
    'Thanks for replying Priya! Let us hop on a quick 15-min call — pick any slot here: https://outreachai.in/meet/arjun-demo',
  ),
}))

vi.mock('@/lib/classifyReply', () => ({
  classifyReplyIfNeeded: vi.fn().mockResolvedValue(undefined),
}))

describe('OAuth Configuration Error Guard (cleanEnvSecret)', () => {
  it('strips trailing newlines, whitespace, and accidental quotes from Vercel env secrets', () => {
    expect(cleanEnvSecret('GOCSPX-secret123\n')).toBe('GOCSPX-secret123')
    expect(cleanEnvSecret('  "GOCSPX-quoted\r\n"  ')).toBe('GOCSPX-quoted')
    expect(cleanEnvSecret("'single-quoted'")).toBe('single-quoted')
    expect(cleanEnvSecret(undefined)).toBe('')
  })
})

describe('Simple LinkedIn Profile Quick-Connect (POST /api/linkedin-accounts)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('normalizes bare LinkedIn usernames into full profile URLs without requiring developer keys', async () => {
    vi.mocked(prisma.linkedInAccount.count).mockResolvedValueOnce(0)
    vi.mocked(prisma.linkedInAccount.create).mockResolvedValueOnce({
      id: 'li_1',
      name: 'Shaurya Mishra',
      profileUrl: 'https://www.linkedin.com/in/shaurya-mishra',
    } as never)

    const req = new NextRequest('http://localhost:3000/api/linkedin-accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Shaurya Mishra', profileUrl: 'shaurya-mishra' }),
    })
    const res = await quickConnectLinkedInRoute(req)
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.account.profileUrl).toBe('https://www.linkedin.com/in/shaurya-mishra')
  })
})

describe('Bulk LinkedIn Outreach & Reply-to-Meeting Loop', () => {
  beforeEach(() => vi.clearAllMocks())

  it('extracts LinkedIn profile slugs and renders personalized templates with meeting links', () => {
    expect(extractLinkedInProfileId('https://www.linkedin.com/in/priya-sharma-99/?trk=public')).toBe('priya-sharma-99')
    expect(extractLinkedInProfileId('@rohan-k')).toBe('rohan-k')

    const msg = renderLinkedInTemplate(
      'Hi {{firstName}}, loved what {{company}} is building! Grab a slot: {{meetingLink}}',
      {
        firstName: 'Priya',
        company: 'CloudScale',
        meetingLink: 'https://outreachai.in/meet/shaurya',
      },
    )
    expect(msg).toBe('Hi Priya, loved what CloudScale is building! Grab a slot: https://outreachai.in/meet/shaurya')
  })

  it('POST /api/linkedin-actions/bulk queues personalized messages, creates Inbox threads, and enables auto-reply', async () => {
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({
      id: 'mp_1',
      slug: 'shaurya-call',
      active: true,
    } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      aiReplyAutoDraft: 'off',
    } as never)
    vi.mocked(prisma.user.update).mockResolvedValueOnce({} as never)
    vi.mocked(prisma.lead.findMany).mockResolvedValueOnce([
      {
        id: 'lead_1',
        firstName: 'Priya',
        lastName: 'Sharma',
        company: 'CloudScale',
        headline: 'VP Engineering',
        linkedinUrl: 'https://www.linkedin.com/in/priya-sharma',
        aiOpener: null,
      },
      {
        id: 'lead_2',
        firstName: 'Rohan',
        lastName: 'Kulkarni',
        company: 'FinPulse',
        headline: 'Founder',
        linkedinUrl: 'https://www.linkedin.com/in/rohan-kulkarni',
        aiOpener: null,
      },
    ] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([] as never)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.contact.create).mockResolvedValue({ id: 'ct_1' } as never)
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({ id: 'conv_1' } as never)
    vi.mocked(prisma.linkedInAction.create)
      .mockResolvedValueOnce({ id: 'act_1' } as never)
      .mockResolvedValueOnce({ id: 'act_2' } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({} as never)
    vi.mocked(prisma.lead.update).mockResolvedValue({} as never)

    const req = new NextRequest('https://outreachai.in/api/linkedin-actions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leadIds: ['lead_1', 'lead_2'],
        actionType: 'chat_message',
        messageTemplate: 'Hi {{firstName}} at {{company}} — let us chat: {{meetingLink}}',
        autoReplyAndBook: true,
      }),
    })

    const res = await bulkLinkedInRoute(req)
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.queuedCount).toBe(2)
    expect(json.queuedItems[0].message).toContain('https://outreachai.in/meet/shaurya-call')
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user_test_123' },
      data: { aiReplyAutoDraft: 'linkedin' },
    })
  })

  it('handleLinkedInInboundReplies drafts an AI conversational reply + booking link when prospect replies', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      aiReplyAutoDraft: 'linkedin',
    } as never)
    vi.mocked(prisma.conversation.findMany).mockResolvedValueOnce([
      {
        id: 'conv_priya',
        leadId: 'lead_1',
        contactId: 'ct_1',
        participantName: 'Priya Sharma',
        messages: [{ direction: 'in', body: 'Sure, tell me more — how does next Tuesday look?' }],
      },
    ] as never)
    vi.mocked(prisma.draftMessage.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.conversation.findFirst).mockResolvedValueOnce({
      id: 'conv_priya',
      participantName: 'Priya Sharma',
      messages: [
        { direction: 'out', body: 'Hi Priya, saw CloudScale is scaling!' },
        { direction: 'in', body: 'Sure, tell me more — how does next Tuesday look?' },
      ],
    } as never)
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({
      id: 'mp_1',
      slug: 'arjun-demo',
      active: true,
    } as never)
    vi.mocked(prisma.draftMessage.create).mockResolvedValueOnce({ id: 'draft_li_1' } as never)

    const drafted = await handleLinkedInInboundReplies('user_test_123', ['priya-sharma'])
    expect(drafted).toBe(1)
    expect(prisma.draftMessage.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channel: 'linkedin',
          conversationId: 'conv_priya',
          status: 'pending',
        }),
      }),
    )
  })

  it('ONE_CLICK_DEFAULT_DM_TEMPLATE fits inside LinkedIn 300-char connection note cap with meeting link intact', () => {
    const rendered = renderLinkedInTemplate(ONE_CLICK_DEFAULT_DM_TEMPLATE, {
      firstName: 'Siddharth',
      lastName: 'Malhotra',
      company: 'Enterprise Cloud Systems India',
      meetingLink: 'https://outreachai.in/meet/shaurya-mishra-9f2a',
    })
    expect(rendered).toContain('https://outreachai.in/meet/shaurya-mishra-9f2a')
    expect(rendered.length).toBeLessThanOrEqual(300)
  })

  it('GET /api/linkedin-actions/status returns live sent/pending/failed counts for 1-Click Autopilot progress', async () => {
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([
      { id: 'act_1', profileId: 'priya-sharma', status: 'done', error: null, doneAt: new Date() },
      { id: 'act_2', profileId: 'rohan-k', status: 'picked_up', error: null, doneAt: null },
      { id: 'act_3', profileId: 'amit-v', status: 'failed', error: 'Profile unavailable', doneAt: new Date() },
    ] as never)

    const req = new NextRequest('https://outreachai.in/api/linkedin-actions/status?ids=act_1,act_2,act_3')
    const res = await linkedInActionsStatusRoute(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json).toMatchObject({
      total: 3,
      sent: 1,
      pending: 1,
      failed: 1,
    })
  })

  it('PATCH /api/linkedin-actions/[id] marks standalone bulk lead status as completed when extension auto-sends DM', async () => {
    vi.mocked(prisma.linkedInAction.findFirst).mockResolvedValueOnce({
      id: 'act_1',
      userId: 'user_test_123',
      leadId: 'lead_99',
      campaignLeadId: null,
      actionType: 'chat_message',
    } as never)
    vi.mocked(prisma.linkedInAction.updateMany).mockResolvedValueOnce({ count: 1 } as never)
    // The route looks the lead up to name the Inbox thread; an unmocked call returns
    // undefined (not a promise) and the route's `.catch()` on it throws.
    vi.mocked(prisma.lead.findUnique).mockResolvedValueOnce({
      firstName: 'Priya',
      lastName: 'Sharma',
      linkedinUrl: 'https://www.linkedin.com/in/priya-sharma',
    } as never)
    vi.mocked(prisma.lead.update).mockResolvedValueOnce({} as never)

    const req = new NextRequest('https://outreachai.in/api/linkedin-actions/act_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    })

    const res = await patchLinkedInActionRoute(req, { params: Promise.resolve({ id: 'act_1' }) })
    expect(res.status).toBe(200)
    expect(prisma.lead.update).toHaveBeenCalledWith({
      where: { id: 'lead_99' },
      data: { status: 'completed' },
    })
  })

  it('PATCH /api/linkedin-actions/[id] ignores a duplicate "done" so the sequence never advances twice', async () => {
    vi.mocked(prisma.linkedInAction.findFirst).mockResolvedValueOnce({
      id: 'act_2', userId: 'user_test_123', leadId: 'lead_1', campaignLeadId: 'cl_1',
      actionType: 'chat_message', status: 'done',
    } as never)
    vi.mocked(prisma.linkedInAction.updateMany).mockResolvedValueOnce({ count: 0 } as never)

    const res = await patchLinkedInActionRoute(
      new NextRequest('https://outreachai.in/api/linkedin-actions/act_2', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done' }),
      }),
      { params: Promise.resolve({ id: 'act_2' }) },
    )
    expect(await res.json()).toMatchObject({ ok: true, duplicate: true })
    expect(prisma.campaignLead.update).not.toHaveBeenCalled()
    expect(prisma.lead.update).not.toHaveBeenCalled()
  })

  it('PATCH /api/linkedin-actions/[id] advances currentStepId with the step so the DM is not queued again', async () => {
    vi.mocked(prisma.linkedInAction.findFirst).mockResolvedValueOnce({
      id: 'act_3', userId: 'user_test_123', leadId: null, campaignLeadId: 'cl_1',
      actionType: 'chat_message', status: 'picked_up',
    } as never)
    vi.mocked(prisma.linkedInAction.updateMany).mockResolvedValueOnce({ count: 1 } as never)
    vi.mocked(prisma.campaignLead.findUnique).mockResolvedValueOnce({
      id: 'cl_1', leadId: 'lead_1', campaignId: 'c1', currentStep: 1,
      campaign: { sequence: { steps: [{ id: 's0', type: 'email' }, { id: 's1', type: 'chat_message' }, { id: 's2', type: 'email', waitDays: 2 }] } },
    } as never)
    vi.mocked(prisma.campaignLead.update).mockResolvedValueOnce({} as never)

    await patchLinkedInActionRoute(
      new NextRequest('https://outreachai.in/api/linkedin-actions/act_3', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done' }),
      }),
      { params: Promise.resolve({ id: 'act_3' }) },
    )
    expect(prisma.campaignLead.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cl_1' },
        data: expect.objectContaining({ currentStep: 2, currentStepId: 's2', status: 'pending' }),
      }),
    )
  })

  it('POST /api/linkedin-actions/bulk skips profiles already messaged and duplicates in one request', async () => {
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({ id: 'mp_1', slug: 'call', active: true } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ aiReplyAutoDraft: 'linkedin' } as never)
    vi.mocked(prisma.lead.findMany).mockResolvedValueOnce([
      { id: 'l1', firstName: 'A', lastName: null, company: null, headline: null, linkedinUrl: 'https://www.linkedin.com/in/already-dmed', aiOpener: null },
      { id: 'l2', firstName: 'B', lastName: null, company: null, headline: null, linkedinUrl: 'https://www.linkedin.com/in/fresh', aiOpener: null },
      { id: 'l3', firstName: 'B', lastName: null, company: null, headline: null, linkedinUrl: 'https://linkedin.com/in/fresh/', aiOpener: null },
    ] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([{ profileId: 'already-dmed' }] as never)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.contact.create).mockResolvedValue({ id: 'ct' } as never)
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({ id: 'conv' } as never)
    vi.mocked(prisma.linkedInAction.create).mockResolvedValueOnce({ id: 'act_new' } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({} as never)
    vi.mocked(prisma.lead.update).mockResolvedValue({} as never)

    const res = await bulkLinkedInRoute(
      new NextRequest('https://outreachai.in/api/linkedin-actions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: ['l1', 'l2', 'l3'], messageTemplate: 'Hi {{firstName}}' }),
      }),
    )
    const json = await res.json()
    expect(json.queuedCount).toBe(1)
    expect(json.skippedAlreadyMessaged).toBe(2)
    expect(prisma.linkedInAction.create).toHaveBeenCalledTimes(1)
  })
})
