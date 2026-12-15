import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  callingCodeOf,
  describeWhatsAppChatId,
  normalizeWhatsAppDigits,
  resolveWhatsAppRecipient,
} from '@/lib/whatsapp/phone'

vi.mock('@/lib/whatsapp/sessionService', () => ({
  sessionService: {
    sendMessage: vi.fn(),
    sendReply: vi.fn(),
    sendMedia: vi.fn(),
  },
  persistWaMessageRecord: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/whatsapp/whatsappService', () => ({
  ensureUserWaOrg: vi.fn().mockResolvedValue({ id: 'org_1', userId: 'user_test_123' }),
}))

import { sessionService } from '@/lib/whatsapp/sessionService'
import { sendWhatsAppSmart } from '@/lib/whatsapp/sendHelper'
import { POST as bulkLinkedInRoute } from '@/app/api/linkedin-actions/bulk/route'
import { ONE_CLICK_DEFAULT_CONNECT_TEMPLATE } from '@/lib/linkedinAutopilotClient'
import { renderLinkedInTemplate } from '@/lib/linkedinAutoReply'

describe('WhatsApp number normalization', () => {
  it('adds the default country code to numbers typed without one', () => {
    expect(normalizeWhatsAppDigits('7262887683', '91')).toBe('917262887683')
    expect(normalizeWhatsAppDigits('072628 87683', '91')).toBe('917262887683')
    expect(normalizeWhatsAppDigits('4155552671', '1')).toBe('14155552671')
  })

  it('keeps numbers that are already international', () => {
    expect(normalizeWhatsAppDigits('+91 98765 43210', '91')).toBe('919876543210')
    expect(normalizeWhatsAppDigits('919876543210', '91')).toBe('919876543210')
    expect(normalizeWhatsAppDigits('+1 415 555 2671', '91')).toBe('14155552671')
    expect(normalizeWhatsAppDigits('0044 20 7946 0958', '91')).toBe('442079460958')
  })

  it('reads phone JIDs without device suffixes and without re-prefixing', () => {
    expect(normalizeWhatsAppDigits('919876543210:12@s.whatsapp.net', '91')).toBe('919876543210')
    expect(normalizeWhatsAppDigits('14155552671@s.whatsapp.net', '91')).toBe('14155552671')
  })

  it('never turns a private ID, group or channel into a phone number', () => {
    expect(normalizeWhatsAppDigits('185783155720372@lid', '91')).toBeNull()
    expect(normalizeWhatsAppDigits('120363419756791965@g.us', '91')).toBeNull()
    expect(normalizeWhatsAppDigits('120363419756791965@newsletter', '91')).toBeNull()
    expect(normalizeWhatsAppDigits('123', '91')).toBeNull()
  })

  it('resolves recipients by kind', () => {
    expect(resolveWhatsAppRecipient('7262887683', '91')).toEqual({
      kind: 'phone',
      jid: '917262887683@s.whatsapp.net',
      digits: '917262887683',
    })
    expect(resolveWhatsAppRecipient('185783155720372:3@lid', '91')).toEqual({
      kind: 'lid',
      jid: '185783155720372@lid',
      digits: null,
    })
    expect(resolveWhatsAppRecipient('120363419756791965@g.us', '91')).toEqual({
      kind: 'group',
      jid: '120363419756791965@g.us',
      digits: null,
    })
    expect(resolveWhatsAppRecipient('status@broadcast', '91')).toBeNull()
  })

  it('reads the country of a connected number and labels chat IDs for the UI', () => {
    expect(callingCodeOf('917262887683')).toBe('91')
    expect(callingCodeOf('14155552671')).toBe('1')
    expect(callingCodeOf('971501234567')).toBe('971')
    expect(callingCodeOf(null)).toBeNull()
    expect(describeWhatsAppChatId('917262887683@s.whatsapp.net')).toBe('+917262887683')
    expect(describeWhatsAppChatId('185783155720372@lid')).toBe('Private WhatsApp ID')
    expect(describeWhatsAppChatId('120363419756791965@g.us')).toBe('WhatsApp group')
  })
})

describe('sendWhatsAppSmart recipient handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ waPhone: '919999900000' } as never)
    vi.mocked(prisma.wa_opt_out.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.lead.findFirst).mockResolvedValue(null)
  })

  it('sends a 10-digit lead number with the country code of the connected phone', async () => {
    vi.mocked(sessionService.sendMessage).mockResolvedValueOnce({ message_id: 'm1' })
    const res = await sendWhatsAppSmart({ userId: 'user_test_123', toPhone: '7262887683', message: 'Hi' })
    expect(sessionService.sendMessage).toHaveBeenCalledWith(
      '919999900000',
      '917262887683@s.whatsapp.net',
      'Hi',
      'org_1',
    )
    expect(res).toMatchObject({ ok: true, chatId: '917262887683@s.whatsapp.net', cleanPhone: '917262887683' })
  })

  it('replies to a private-ID chat on that ID instead of a made-up phone number', async () => {
    vi.mocked(sessionService.sendMessage).mockResolvedValueOnce({ message_id: 'm2' })
    await sendWhatsAppSmart({ userId: 'user_test_123', toPhone: '185783155720372@lid', message: 'Hi' })
    expect(sessionService.sendMessage).toHaveBeenCalledWith(
      '919999900000',
      '185783155720372@lid',
      'Hi',
      'org_1',
    )
  })

  it('offers no wa.me link when the number is not on WhatsApp', async () => {
    vi.mocked(sessionService.sendMessage).mockRejectedValueOnce(
      new Error('Invalid WhatsApp number: +917262887683 is not registered on WhatsApp. Check the number and its country code.'),
    )
    const res = await sendWhatsAppSmart({ userId: 'user_test_123', toPhone: '7262887683', message: 'Hi' })
    expect(res.ok).toBe(false)
    expect(res.ok === false && res.waMeUrl).toBe('')
    expect(res.ok === false && res.reason).toMatch(/not registered on WhatsApp/)
  })

  it('offers no wa.me link for a private-ID chat when the phone is offline', async () => {
    vi.mocked(sessionService.sendMessage).mockRejectedValueOnce(new Error('WhatsApp phone session not connected'))
    const res = await sendWhatsAppSmart({ userId: 'user_test_123', toPhone: '185783155720372@lid', message: 'Hi' })
    expect(res.ok === false && res.waMeUrl).toBe('')
    expect(res.ok === false && res.reason).toMatch(/no phone number/)
  })

  it('falls back to a wa.me link with the full international number when the phone is offline', async () => {
    vi.mocked(sessionService.sendMessage).mockRejectedValueOnce(new Error('WhatsApp phone session not connected'))
    const res = await sendWhatsAppSmart({ userId: 'user_test_123', toPhone: '7262887683', message: 'Hi there' })
    expect(res.ok === false && res.waMeUrl).toBe('https://wa.me/917262887683?text=Hi%20there')
  })
})

describe('Lead list LinkedIn outreach sends connection requests', () => {
  beforeEach(() => vi.clearAllMocks())

  it('default connection note fits the 200-character free-account limit', () => {
    const note = renderLinkedInTemplate(ONE_CLICK_DEFAULT_CONNECT_TEMPLATE, {
      firstName: 'Bartholomew',
      company: 'An Extremely Long Company Name Private Limited',
      meetingLink: 'https://outreachai.in/meet/shaurya',
    })
    expect(note.length).toBeLessThanOrEqual(200)
    expect(note).not.toContain('http')
  })

  it('queues connection requests and retires pending DMs to the same people', async () => {
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({ id: 'mp_1', slug: 'shaurya-call', active: true } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ aiReplyAutoDraft: 'linkedin' } as never)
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
    ] as never)
    vi.mocked(prisma.linkedInAction.findMany).mockResolvedValueOnce([] as never)
    vi.mocked(prisma.linkedInAction.updateMany).mockResolvedValueOnce({ count: 1 } as never)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.contact.create).mockResolvedValue({ id: 'ct_1' } as never)
    vi.mocked(prisma.conversation.upsert).mockResolvedValue({ id: 'conv_1' } as never)
    vi.mocked(prisma.linkedInAction.create).mockResolvedValueOnce({ id: 'act_1' } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({} as never)
    vi.mocked(prisma.lead.update).mockResolvedValue({} as never)

    const res = await bulkLinkedInRoute(
      new NextRequest('https://outreachai.in/api/linkedin-actions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadIds: ['lead_1'],
          actionType: 'connection_request',
          messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
        }),
      }),
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.queuedItems[0]).toMatchObject({ actionType: 'connection_request' })
    expect(json.queuedItems[0].message).toContain('Hi Priya')
    expect(prisma.linkedInAction.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user_test_123',
        actionType: 'chat_message',
        status: 'pending',
        profileId: { in: ['priya-sharma'] },
      },
      data: { status: 'failed', error: 'Replaced by a connection request' },
    })
    expect(prisma.linkedInAction.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ actionType: 'connection_request' }) }),
    )
  })

  it('leaves the DM queue alone when sending DMs', async () => {
    vi.mocked(prisma.meetingPage.findUnique).mockResolvedValueOnce({ id: 'mp_1', slug: 'shaurya-call', active: true } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ aiReplyAutoDraft: 'linkedin' } as never)
    vi.mocked(prisma.lead.findMany).mockResolvedValueOnce([] as never)

    await bulkLinkedInRoute(
      new NextRequest('https://outreachai.in/api/linkedin-actions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds: ['lead_1'], actionType: 'chat_message', messageTemplate: 'Hi' }),
      }),
    )
    expect(prisma.linkedInAction.updateMany).not.toHaveBeenCalled()
  })
})
