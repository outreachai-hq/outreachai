import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { GET as getSessionToken, POST as postSessionToken } from '@/app/api/extension/session-token/route'
import { POST as postProspectContext } from '@/app/api/extension/prospect-context/route'
import { POST as postLogSent } from '@/app/api/extension/log-sent/route'
import { POST as postInboxSync } from '@/app/api/inbox/sync/route'

vi.mock('@/lib/ai', () => ({
  generateText: vi.fn().mockResolvedValue(
    'Hi Dhaval, loved seeing how you are scaling strategy and transformation systems at Receivables Exchange of India Ltd (RXIL). Open to a quick 15-min chat this week?',
  ),
}))

describe('Chrome Extension v2.0 — Auto-Auth, DB Prospect Merge, 1-Click Send & Bidirectional Inbox/Dashboard Sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      user: { id: 'user_test_123', email: 'founder@outreachai.in', name: 'Founder' },
    } as never)
    vi.mocked(prisma.lead.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.contact.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.company.upsert).mockResolvedValue({ id: 'comp_rxil_1' } as never)
  })

  it('mints extension JWT via GET /api/extension/session-token using existing browser cookie without re-login', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user_test_123',
      email: 'founder@outreachai.in',
      name: 'Founder',
      plan: 'pro',
    } as never)
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    vi.mocked(prisma.linkedInAccount.count).mockResolvedValue(1)

    const req = new NextRequest('https://outreachai.in/api/extension/session-token', {
      method: 'GET',
      headers: {
        cookie: '__Secure-authjs.session-token=valid_session_cookie_value',
      },
    })
    const res = await getSessionToken(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.token).toBeTruthy()
    expect(json.email).toBe('founder@outreachai.in')
    expect(json.plan).toBe('pro')

    // Also ensure POST without cookie and without allowDemoSandbox rejects cleanly with 401
    const unauthRes = await postSessionToken(
      new NextRequest('https://outreachai.in/api/extension/session-token', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    )
    expect(unauthRes.status).toBe(401)
  })

  it('merges previously fetched DB Lead company & headline when LinkedIn DOM misses company and strips garbage "LinkedIn" name', async () => {
    vi.mocked(prisma.lead.findFirst).mockResolvedValue({
      id: 'lead_dhaval_1',
      firstName: 'Dhaval',
      lastName: 'Kulkarni',
      company: 'Receivables Exchange of India Ltd (RXIL)',
      headline: 'Transformation Lead | Strategy | Scaling Systems, Driving Business Impact',
      linkedinUrl: 'https://www.linkedin.com/in/dhavalkulkarni',
      linkedinExperience: [
        {
          title: 'Transformation Lead',
          company: 'Receivables Exchange of India Ltd (RXIL)',
        },
      ],
    } as never)
    vi.mocked(prisma.linkedInAction.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.conversation.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.bookedAgent.findFirst).mockResolvedValue({
      offerBrief: 'AI outbound agents that book qualified B2B meetings on pay-per-outcome',
      targetRole: 'Transformation & Ops Leaders',
    } as never)
    vi.mocked(prisma.meetingPage.findFirst).mockResolvedValue({
      slug: 'founder-intro',
      active: true,
    } as never)

    const req = new NextRequest('https://outreachai.in/api/extension/prospect-context', {
      method: 'POST',
      body: JSON.stringify({
        profileId: 'dhavalkulkarni',
        linkedinUrl: 'https://www.linkedin.com/in/dhavalkulkarni/',
        // Simulate worst-case DOM scrape where h1 grabbed "LinkedIn" and missed company
        name: 'LinkedIn',
        company: '',
        headline: '',
      }),
    })

    const res = await postProspectContext(req)
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.prospect.name).toBe('Dhaval Kulkarni')
    expect(json.prospect.firstName).toBe('Dhaval')
    expect(json.prospect.company).toBe('Receivables Exchange of India Ltd (RXIL)')
    expect(json.prospect.headline).toContain('Transformation Lead')
    expect(json.prospect.fromDatabase).toBe(true)
    expect(json.message).toContain('Dhaval')
    expect(json.message).toContain('Receivables Exchange of India Ltd (RXIL)')
    expect(json.message).not.toMatch(/\[company\]|\{\{company\}\}/i)
  })

  it('logs 1-click sent LinkedIn message into Unified Inbox, updates Lead/Contact, and emits Dashboard activity', async () => {
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({
      id: 'conv_dhaval_1',
      userId: 'user_test_123',
      channel: 'linkedin',
      linkedinProfileId: 'dhavalkulkarni',
    } as never)
    vi.mocked(prisma.message.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.message.create).mockResolvedValue({
      id: 'msg_out_1',
      conversationId: 'conv_dhaval_1',
      direction: 'out',
      body: 'Hi Dhaval, loved seeing your work at RXIL!',
    } as never)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.contact.create).mockResolvedValue({
      id: 'contact_dhaval_1',
      userId: 'user_test_123',
      profileId: 'dhavalkulkarni',
      name: 'Dhaval Kulkarni',
      companyId: null,
    } as never)
    vi.mocked(prisma.lead.findFirst).mockResolvedValue({
      id: 'lead_dhaval_1',
      company: 'Receivables Exchange of India Ltd (RXIL)',
      headline: 'Transformation Lead',
    } as never)
    vi.mocked(prisma.lead.update).mockResolvedValue({} as never)
    vi.mocked(prisma.linkedInAction.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.leadActivity.create).mockResolvedValue({ id: 'act_sent_1' } as never)

    const req = new NextRequest('https://outreachai.in/api/extension/log-sent', {
      method: 'POST',
      body: JSON.stringify({
        profileId: 'dhavalkulkarni',
        name: 'Dhaval Kulkarni',
        company: 'Receivables Exchange of India Ltd (RXIL)',
        headline: 'Transformation Lead',
        linkedinUrl: 'https://www.linkedin.com/in/dhavalkulkarni',
        message: 'Hi Dhaval, loved seeing your work at RXIL!',
        deliveryMethod: 'dm',
      }),
    })

    const res = await postLogSent(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.ok).toBe(true)
    expect(json.conversationSynced).toBe(true)

    expect(prisma.conversation.upsert).toHaveBeenCalledTimes(1)
    expect(prisma.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          conversationId: 'conv_dhaval_1',
          direction: 'out',
          body: 'Hi Dhaval, loved seeing your work at RXIL!',
        }),
      }),
    )
    expect(prisma.lead.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lead_dhaval_1' },
        data: expect.objectContaining({ status: 'completed' }),
      }),
    )
    expect(prisma.leadActivity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'linkedin.message_sent',
          channel: 'linkedin',
          source: 'extension',
        }),
      }),
    )
  })

  it('detects incoming LinkedIn prospect reply via /api/inbox/sync, marks Inbox unread, updates Lead to replied, and notifies Dashboard', async () => {
    // Existing conversation had our outbound message last
    vi.mocked(prisma.conversation.findMany).mockResolvedValue([
      {
        id: 'conv_dhaval_1',
        linkedinProfileId: 'dhavalkulkarni',
        messages: [{ body: 'Hi Dhaval, loved seeing your work at RXIL!', direction: 'out' }],
      },
    ] as never)
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({
      id: 'conv_dhaval_1',
      userId: 'user_test_123',
      channel: 'linkedin',
      linkedinProfileId: 'dhavalkulkarni',
      unread: true,
    } as never)
    vi.mocked(prisma.message.findFirst).mockResolvedValue({
      body: 'Hi Dhaval, loved seeing your work at RXIL!',
      direction: 'out',
    } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({
      id: 'msg_in_1',
      conversationId: 'conv_dhaval_1',
      direction: 'in',
      body: 'Thanks! Happy to connect this Thursday afternoon.',
    } as never)
    vi.mocked(prisma.contact.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.lead.findFirst).mockResolvedValue({ id: 'lead_dhaval_1' } as never)
    vi.mocked(prisma.lead.update).mockResolvedValue({} as never)
    vi.mocked(prisma.leadActivity.create).mockResolvedValue({ id: 'act_reply_1' } as never)

    const req = new NextRequest('https://outreachai.in/api/inbox/sync', {
      method: 'POST',
      body: JSON.stringify({
        threads: [
          {
            profileId: 'dhavalkulkarni',
            participantName: 'Dhaval Kulkarni',
            participantUrl: 'https://www.linkedin.com/in/dhavalkulkarni',
            lastMessage: 'Thanks! Happy to connect this Thursday afternoon.',
            lastSenderIsMe: false,
            unread: true,
          },
        ],
      }),
    })

    const res = await postInboxSync(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.newRepliesCount).toBe(1)
    expect(json.newReplies[0]).toEqual({
      profileId: 'dhavalkulkarni',
      participantName: 'Dhaval Kulkarni',
      lastMessage: 'Thanks! Happy to connect this Thursday afternoon.',
    })

    expect(prisma.lead.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'lead_dhaval_1' },
        data: { status: 'replied' },
      }),
    )
    expect(prisma.leadActivity.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'linkedin.message_received',
          channel: 'linkedin',
          source: 'extension',
          body: 'Thanks! Happy to connect this Thursday afternoon.',
        }),
      }),
    )
  })
})
