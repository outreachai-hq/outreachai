import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const generateTextMock = vi.fn()
const sendViaAccountMock = vi.fn()
vi.mock('@/lib/ai', () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
}))
vi.mock('../../lib/ai', () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
}))
vi.mock('@/lib/email/transport', () => ({
  buildAgentMessageId: (runId: string) => `<booked-${runId}.test@outreachai.in>`,
  sendViaAccount: (...args: unknown[]) => sendViaAccountMock(...args),
}))
vi.mock('../../lib/email/transport', () => ({
  buildAgentMessageId: (runId: string) => `<booked-${runId}.test@outreachai.in>`,
  sendViaAccount: (...args: unknown[]) => sendViaAccountMock(...args),
}))

import {
  addWorkingDays,
  transition,
  type MachineRunState,
} from '@/lib/booked/machine'
import { generateSafeColdDraft, validateOutreachDraft } from '@/lib/booked/drafter'
import {
  createBookingRunToken,
  createUnsubscribeToken,
  verifyBookingRunToken,
  verifyUnsubscribeToken,
} from '@/lib/booked/tokens'
import { claimDueRuns, isBookedEnabled, tickAllBookedAgents } from '@/lib/booked/runner'
import { internalApproveAndSend } from '@/lib/drafts'
import { GET as unsubscribeGet, POST as unsubscribePost } from '@/app/api/booked/unsubscribe/route'
import { prisma } from '@/lib/prisma'

function makeBaseRun(overrides?: Partial<MachineRunState>): MachineRunState {
  return {
    id: 'run-1',
    status: 'active',
    currentStep: 'research',
    nextActionAt: new Date('2026-12-01T10:00:00.000Z'),
    attempts: 0,
    followUpsSent: 0,
    rebuttalsSent: 0,
    lastMessageId: null,
    bookingId: null,
    dealId: null,
    emailSubject: null,
    emailBody: null,
    replyBody: null,
    replyClass: null,
    meetingTime: null,
    meetingVerified: false,
    completedAt: null,
    error: null,
    ...overrides,
  }
}

describe('Booked state machine (pure transitions)', () => {
  const now = new Date('2026-12-07T10:00:00.000Z') // Monday

  it('a deferred follow-up stays a follow-up instead of re-sending the original email', () => {
    const retryAt = new Date(now.getTime() + 3_600_000)
    const waiting = { ...makeBaseRun(), currentStep: 'waiting_reply' as const, followUpsSent: 1 }
    const deferredFollowUp = transition(waiting, { type: 'WAIT_WINDOW', retryAt })
    expect(deferredFollowUp.next.currentStep).toBe('waiting_reply')
    expect(deferredFollowUp.next.followUpsSent).toBe(1)
    expect(deferredFollowUp.next.nextActionAt).toEqual(retryAt)

    const deferredFirstSend = transition({ ...makeBaseRun(), currentStep: 'send' }, { type: 'WAIT_WINDOW', retryAt })
    expect(deferredFirstSend.next.currentStep).toBe('send')
  })

  it('adds working days skipping Saturday and Sunday', () => {
    const friday = new Date('2026-12-04T10:00:00.000Z') // Friday
    const plus1 = addWorkingDays(friday, 1)
    const plus4 = addWorkingDays(friday, 4)
    expect(plus1.toISOString().slice(0, 10)).toBe('2026-12-07') // Monday
    expect(plus4.toISOString().slice(0, 10)).toBe('2026-12-10') // Thursday
  })

  it('transitions research -> draft -> awaiting_approval vs autopilot send', () => {
    const passed = transition(makeBaseRun(), { type: 'RESEARCH_PASSED', now })
    expect(passed.next.currentStep).toBe('draft')

    const approveDraft = transition(passed.next, {
      type: 'DRAFT_CREATED',
      subject: 'Quick note on Acme scaling',
      body: 'Hi Alex, saw Acme launched its B2B API this quarter. Open to a quick chat?',
      mode: 'approve',
      now,
    })
    expect(approveDraft.next.currentStep).toBe('awaiting_approval')
    expect(approveDraft.next.nextActionAt).toBeNull()

    const autoDraft = transition(passed.next, {
      type: 'DRAFT_CREATED',
      subject: 'Quick note on Acme scaling',
      body: 'Hi Alex, saw Acme launched its B2B API this quarter. Open to a quick chat?',
      mode: 'autopilot',
      now,
    })
    expect(autoDraft.next.currentStep).toBe('send')
    expect(autoDraft.next.nextActionAt?.getTime()).toBe(now.getTime())
  })

  it('schedules 2 follow-ups then closes after 2 follow-ups exhausted', () => {
    const sent = transition(makeBaseRun({ currentStep: 'send' }), {
      type: 'EMAIL_SENT',
      messageId: '<msg-0@outreachai.in>',
      now,
    })
    expect(sent.next.currentStep).toBe('waiting_reply')
    expect(sent.next.lastMessageId).toBe('<msg-0@outreachai.in>')
    expect(sent.next.followUpsSent).toBe(0)

    const fu1 = transition(sent.next, {
      type: 'FOLLOW_UP_DUE',
      messageId: '<msg-1@outreachai.in>',
      now,
    })
    expect(fu1.next.followUpsSent).toBe(1)
    expect(fu1.next.lastMessageId).toBe('<msg-1@outreachai.in>')
    expect(fu1.next.currentStep).toBe('waiting_reply')

    const fu2 = transition(fu1.next, {
      type: 'FOLLOW_UP_DUE',
      messageId: '<msg-2@outreachai.in>',
      now,
    })
    expect(fu2.next.followUpsSent).toBe(2)
    expect(fu2.next.lastMessageId).toBe('<msg-2@outreachai.in>')

    const closed = transition(fu2.next, { type: 'FOLLOW_UP_DUE', now })
    expect(closed.next.currentStep).toBe('closed')
    expect(closed.next.status).toBe('completed')
  })

  it('enforces 0.80 confidence cutoff on interested replies and 2-rebuttal cap', () => {
    const highConf = transition(makeBaseRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'interested',
      confidence: 0.85,
      now,
    })
    expect(highConf.next.currentStep).toBe('booking')
    expect(highConf.next.status).toBe('active')
    expect(highConf.effects).toContainEqual({
      type: 'CHARGE_OUTCOME',
      outcomeType: 'positive_reply',
    })

    const lowConf = transition(makeBaseRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'interested',
      confidence: 0.62,
      now,
    })
    expect(lowConf.next.status).toBe('paused')
    expect(lowConf.effects.some((e) => e.type === 'CHARGE_OUTCOME')).toBe(false)
    expect(lowConf.effects.some((e) => e.type === 'CREATE_ESCALATION_TASK')).toBe(true)

    const r1 = transition(makeBaseRun({ currentStep: 'classifying', rebuttalsSent: 0 }), {
      type: 'REPLY_CLASSIFIED',
      label: 'objection',
      confidence: 0.9,
      now,
    })
    expect(r1.next.currentStep).toBe('handling_objection')
    expect(r1.next.rebuttalsSent).toBe(1)

    const cap = transition(makeBaseRun({ currentStep: 'classifying', rebuttalsSent: 2 }), {
      type: 'REPLY_CLASSIFIED',
      label: 'objection',
      confidence: 0.9,
      now,
    })
    expect(cap.next.currentStep).toBe('closed')
    expect(cap.next.status).toBe('completed')
    expect(cap.effects.some((e) => e.type === 'CREATE_ESCALATION_TASK')).toBe(true)
  })

  it('suppresses not_interested, schedules 48h meeting verify, and retries 1m/5m/30m before failing', () => {
    const notInt = transition(makeBaseRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'not_interested',
      confidence: 0.95,
      now,
    })
    expect(notInt.next.currentStep).toBe('closed')
    expect(notInt.effects).toContainEqual({ type: 'SUPPRESS_EMAIL', reason: 'not_interested' })

    const endAt = new Date('2026-12-08T15:30:00.000Z')
    const booked = transition(makeBaseRun({ currentStep: 'meeting_proposed' }), {
      type: 'MEETING_BOOKED',
      bookingId: 'bk-1',
      meetingTime: new Date('2026-12-08T15:00:00.000Z'),
      endAt,
      dealId: 'deal-1',
    })
    expect(booked.next.nextActionAt?.getTime()).toBe(endAt.getTime() + 48 * 60 * 60 * 1000)

    const verified = transition(booked.next, { type: 'MEETING_VERIFIED', now })
    expect(verified.next.currentStep).toBe('meeting_verified')
    expect(verified.next.meetingVerified).toBe(true)
    expect(verified.effects).toContainEqual({
      type: 'CHARGE_OUTCOME',
      outcomeType: 'meeting_verified',
    })
    expect(verified.effects).toContainEqual({ type: 'ADVANCE_DEAL_HELD' })

    // 3 retry delays: +1m, +5m, +30m, then 4th error marks failed
    const e1 = transition(makeBaseRun({ currentStep: 'send' }), {
      type: 'STEP_TRANSIENT_ERROR',
      error: 'smtp timeout',
      now,
    })
    expect(e1.next.status).toBe('active')
    expect(e1.next.nextActionAt?.getTime()).toBe(now.getTime() + 60_000)

    const e2 = transition(e1.next, { type: 'STEP_TRANSIENT_ERROR', error: 'smtp timeout', now })
    expect(e2.next.nextActionAt?.getTime()).toBe(now.getTime() + 5 * 60_000)

    const e3 = transition(e2.next, { type: 'STEP_TRANSIENT_ERROR', error: 'smtp timeout', now })
    expect(e3.next.nextActionAt?.getTime()).toBe(now.getTime() + 30 * 60_000)

    const e4 = transition(e3.next, { type: 'STEP_TRANSIENT_ERROR', error: 'smtp timeout', now })
    expect(e4.next.status).toBe('failed')
    expect(e4.next.currentStep).toBe('failed')
    expect(e4.next.nextActionAt).toBeNull()
  })
})

describe('Booked drafter, tokens, unsubscribe, and kill switch', () => {
  const prevBookedEnabled = process.env.BOOKED_ENABLED

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.BOOKED_ENABLED = 'true'
  })

  afterEach(() => {
    process.env.BOOKED_ENABLED = prevBookedEnabled
  })

  it('rejects unreplaced placeholders, disallowed links, and spam phrases', () => {
    const bad = validateOutreachDraft({
      subject: 'Hello {{firstName}}',
      body: 'I hope this email finds you well! Check https://evil.example/spam for synergy.',
    })
    expect(bad.valid).toBe(false)
    expect(bad.errors.length).toBeGreaterThanOrEqual(3)

    const ok = validateOutreachDraft({
      subject: 'Quick note on Stripe reconciliation',
      body: 'Hi Rahul, noticed PhonePe is hiring payments PMs. We cut payout reconciliation time by 40 percent for fintech teams. Worth a 10-minute look?',
    })
    expect(ok.valid).toBe(true)
  })

  it('retries generation once on validation failure and escalates after second failure', async () => {
    generateTextMock
      .mockResolvedValueOnce(
        JSON.stringify({
          subject: 'Hi {{firstName}}',
          body: 'I hope this email finds you well and brings synergy.',
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          subject: 'Cutting payout QA at PhonePe',
          body: 'Hi Rahul, we help payments teams automate webhook QA before settlement windows. Open to a brief 10-minute chat this week?',
        }),
      )

    const res = await generateSafeColdDraft({
      userId: 'u1',
      offerBrief: 'Automated webhook QA for fintech payment teams.',
      senderName: 'Akhilesh',
      lead: { firstName: 'Rahul', company: 'PhonePe' },
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.attemptsUsed).toBe(2)
    }

    generateTextMock.mockResolvedValue('not json at all')
    const failRes = await generateSafeColdDraft({
      userId: 'u1',
      offerBrief: 'Automated webhook QA for fintech payment teams.',
      senderName: 'Akhilesh',
      lead: { firstName: 'Rahul', company: 'PhonePe' },
    })
    expect(failRes.ok).toBe(false)
  })

  it('signs and verifies booking run tokens and unsubscribe tokens securely', () => {
    const rTok = createBookingRunToken('run_abc_123')
    expect(verifyBookingRunToken(rTok)).toBe('run_abc_123')
    expect(verifyBookingRunToken(`${rTok}x`)).toBeNull()

    const uTok = createUnsubscribeToken({
      userId: 'user-1',
      email: 'Lead@Example.COM',
      agentRunId: 'run_abc_123',
    })
    expect(verifyUnsubscribeToken(uTok)).toEqual({
      userId: 'user-1',
      email: 'lead@example.com',
      agentRunId: 'run_abc_123',
    })
    expect(verifyUnsubscribeToken('tampered.token')).toBeNull()
  })

  it('handles RFC 8058 GET & POST one-click unsubscribe and closes active AgentRun', async () => {
    const token = createUnsubscribeToken({
      userId: 'user-1',
      email: 'prospect@acme.com',
      agentRunId: 'run-99',
    })
    vi.mocked(prisma.marketingCampaignSend.findMany).mockResolvedValue([])
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([])
    vi.mocked(prisma.unsubscribe.upsert).mockResolvedValue({} as never)
    vi.mocked(prisma.agentRun.updateMany).mockResolvedValue({ count: 1 } as never)

    const getRes = await unsubscribeGet(
      new NextRequest(`http://localhost/api/booked/unsubscribe?t=${encodeURIComponent(token)}`),
    )
    expect(getRes.status).toBe(200)
    expect(await getRes.text()).toContain('unsubscribed')
    expect(prisma.unsubscribe.upsert).toHaveBeenCalled()
    expect(prisma.agentRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-99', status: { in: ['active', 'paused'] } },
        data: expect.objectContaining({ currentStep: 'closed', status: 'completed' }),
      }),
    )

    const postRes = await unsubscribePost(
      new NextRequest(`http://localhost/api/booked/unsubscribe?t=${encodeURIComponent(token)}`, {
        method: 'POST',
      }),
    )
    expect(postRes.status).toBe(200)
    expect(await postRes.json()).toEqual({ ok: true, unsubscribed: 'prospect@acme.com' })
  })

  it('respects BOOKED_ENABLED=false kill switch', async () => {
    process.env.BOOKED_ENABLED = 'false'
    expect(isBookedEnabled()).toBe(false)
    expect(await claimDueRuns(10)).toEqual([])
    expect(await tickAllBookedAgents()).toEqual({
      killed: true,
      agentsTicked: 0,
      researched: 0,
      runsProcessed: 0,
    })
  })

  it('transitions awaiting_approval AgentRun to waiting_reply on internalApproveAndSend', async () => {
    sendViaAccountMock.mockResolvedValue({ messageId: 'smtp-id-1' })
    vi.mocked(prisma.lead.findFirst).mockResolvedValue({
      email: 'rahul@phonepe.com',
      firstName: 'Rahul',
      lastName: 'Mehta',
    } as never)
    vi.mocked(prisma.agentRun.findUnique).mockResolvedValue({
      id: 'run-approve-1',
      agent: { emailAccountId: 'acct-1' },
    } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({
      id: 'acct-1',
      userId: 'user-1',
      provider: 'ses',
      name: 'Founder',
      email: 'akhilesh@outreachai.in',
      signature: null,
    } as never)
    vi.mocked(prisma.emailMessage.create).mockResolvedValue({ id: 'em-1' } as never)
    vi.mocked(prisma.draftMessage.update).mockResolvedValue({} as never)
    vi.mocked(prisma.agentRun.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.agentEvent.create).mockResolvedValue({} as never)

    const result = await internalApproveAndSend({
      userId: 'user-1',
      draft: {
        id: 'draft-1',
        userId: 'user-1',
        leadId: 'lead-1',
        agentRunId: 'run-approve-1',
        conversationId: null,
        channel: 'email',
        subject: 'Quick note on settlement QA',
        body: 'Hi Rahul, noticed PhonePe is scaling instant settlement webhooks. Open to a 10-minute chat?',
        status: 'pending',
        rationale: null,
        source: 'booked_agent',
        actionPayload: null,
        approvedAt: null,
        rejectedAt: null,
        sentMessageId: null,
        error: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as never,
    })

    expect(result.sentMessageId).toBe('em-1')
    expect(sendViaAccountMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'acct-1' }),
      expect.objectContaining({
        to: 'rahul@phonepe.com',
        messageId: '<booked-run-approve-1.test@outreachai.in>',
      }),
    )
    expect(prisma.agentRun.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-approve-1', currentStep: 'awaiting_approval' },
        data: expect.objectContaining({
          status: 'active',
          currentStep: 'waiting_reply',
          lastMessageId: '<booked-run-approve-1.test@outreachai.in>',
        }),
      }),
    )
  })
})
