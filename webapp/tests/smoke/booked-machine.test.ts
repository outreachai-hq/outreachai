import { describe, it, expect } from 'vitest'
import { addWorkingDays, transition, type MachineRunState } from '@/lib/booked/machine'

function makeRun(overrides?: Partial<MachineRunState>): MachineRunState {
  return {
    id: 'run_1',
    status: 'active',
    currentStep: 'research',
    nextActionAt: new Date('2026-12-07T10:00:00Z'), // Monday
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

describe('Booked pure state machine (lib/booked/machine.ts)', () => {
  const now = new Date('2026-12-11T10:00:00Z') // Friday

  it('addWorkingDays skips Saturday and Sunday accurately', () => {
    const afterOne = addWorkingDays(now, 1) // Friday + 1 working day => Monday Dec 14
    expect(afterOne.getUTCDay()).toBe(1)
    expect(afterOne.toISOString().slice(0, 10)).toBe('2026-12-14')

    const afterThree = addWorkingDays(now, 3) // Friday + 3 working days => Wednesday Dec 16
    expect(afterThree.getUTCDay()).toBe(3)
    expect(afterThree.toISOString().slice(0, 10)).toBe('2026-12-16')
  })

  it('RESEARCH_PASSED advances to draft and resets attempts/error', () => {
    const out = transition(makeRun({ attempts: 2, error: 'temp' }), {
      type: 'RESEARCH_PASSED',
      now,
    })
    expect(out.next.currentStep).toBe('draft')
    expect(out.next.status).toBe('active')
    expect(out.next.attempts).toBe(0)
    expect(out.next.error).toBeNull()
  })

  it('RESEARCH_SKIPPED closes the run without charging', () => {
    const out = transition(makeRun(), {
      type: 'RESEARCH_SKIPPED',
      reason: 'Below minScore',
      now,
    })
    expect(out.next.status).toBe('completed')
    expect(out.next.currentStep).toBe('closed')
    expect(out.effects.some((e) => e.type === 'CHARGE_OUTCOME')).toBe(false)
  })

  it('DRAFT_CREATED routes approve mode to awaiting_approval and autopilot to send', () => {
    const approveOut = transition(makeRun({ currentStep: 'draft' }), {
      type: 'DRAFT_CREATED',
      subject: 'Quick question',
      body: 'Saw your recent hiring post — open to comparing outbound notes?',
      mode: 'approve',
      now,
    })
    expect(approveOut.next.currentStep).toBe('awaiting_approval')
    expect(approveOut.next.nextActionAt).toBeNull()

    const autoOut = transition(makeRun({ currentStep: 'draft' }), {
      type: 'DRAFT_CREATED',
      subject: 'Quick question',
      body: 'Saw your recent hiring post — open to comparing outbound notes?',
      mode: 'autopilot',
      now,
    })
    expect(autoOut.next.currentStep).toBe('send')
    expect(autoOut.next.nextActionAt).toEqual(now)
  })

  it('DRAFT_HUMAN_REVIEW escalates invalid AI drafts to Outreach Queue', () => {
    const out = transition(makeRun({ currentStep: 'draft' }), {
      type: 'DRAFT_HUMAN_REVIEW',
      subject: 'Draft',
      body: 'Body',
      reason: 'Validator rejected URL',
    })
    expect(out.next.currentStep).toBe('awaiting_approval')
    expect(out.effects[0]).toMatchObject({ type: 'CREATE_HUMAN_REVIEW_DRAFT' })
  })

  it('EMAIL_SENT schedules waiting_reply +3 working days and FOLLOW_UP_DUE caps at 2 follow-ups', () => {
    const sent = transition(makeRun({ currentStep: 'send' }), {
      type: 'EMAIL_SENT',
      messageId: '<msg1@outreachai.in>',
      now,
    })
    expect(sent.next.currentStep).toBe('waiting_reply')
    expect(sent.next.lastMessageId).toBe('<msg1@outreachai.in>')

    const fu1 = transition(sent.next, { type: 'FOLLOW_UP_DUE', messageId: '<msg2@outreachai.in>', now })
    expect(fu1.next.followUpsSent).toBe(1)
    expect(fu1.next.currentStep).toBe('waiting_reply')

    const fu2 = transition(fu1.next, { type: 'FOLLOW_UP_DUE', messageId: '<msg3@outreachai.in>', now })
    expect(fu2.next.followUpsSent).toBe(2)

    const exhausted = transition(fu2.next, { type: 'FOLLOW_UP_DUE', now })
    expect(exhausted.next.status).toBe('completed')
    expect(exhausted.next.currentStep).toBe('closed')
  })

  it('REPLY_CLASSIFIED handles high-confidence vs low-confidence interested replies safely', () => {
    const highConf = transition(makeRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'interested',
      confidence: 0.92,
      now,
    })
    expect(highConf.next.status).toBe('active')
    expect(highConf.next.currentStep).toBe('booking')
    expect(highConf.effects).toContainEqual({
      type: 'CHARGE_OUTCOME',
      outcomeType: 'positive_reply',
    })

    const lowConf = transition(makeRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'interested',
      confidence: 0.65,
      now,
    })
    expect(lowConf.next.status).toBe('paused')
    expect(lowConf.next.currentStep).toBe('booking')
    expect(lowConf.effects.some((e) => e.type === 'CHARGE_OUTCOME')).toBe(false)
    expect(lowConf.effects.some((e) => e.type === 'CREATE_ESCALATION_TASK')).toBe(true)
  })

  it('REPLY_CLASSIFIED caps objection/question rebuttals at 2 and suppresses not_interested', () => {
    const r1 = transition(makeRun({ currentStep: 'classifying', rebuttalsSent: 0 }), {
      type: 'REPLY_CLASSIFIED',
      label: 'objection',
      confidence: 0.9,
      now,
    })
    expect(r1.next.currentStep).toBe('handling_objection')
    expect(r1.next.rebuttalsSent).toBe(1)

    const rMax = transition(makeRun({ currentStep: 'classifying', rebuttalsSent: 2 }), {
      type: 'REPLY_CLASSIFIED',
      label: 'question',
      confidence: 0.9,
      now,
    })
    expect(rMax.next.status).toBe('completed')
    expect(rMax.next.currentStep).toBe('closed')
    expect(rMax.effects.some((e) => e.type === 'CREATE_ESCALATION_TASK')).toBe(true)

    const optOut = transition(makeRun({ currentStep: 'classifying' }), {
      type: 'REPLY_CLASSIFIED',
      label: 'not_interested',
      confidence: 0.99,
      now,
    })
    expect(optOut.next.currentStep).toBe('closed')
    expect(optOut.effects).toContainEqual({ type: 'SUPPRESS_EMAIL', reason: 'not_interested' })
  })

  it('MEETING_BOOKED sets 48h verification timer and MEETING_VERIFIED charges $25 + advances deal', () => {
    const start = new Date('2026-12-15T14:00:00Z')
    const end = new Date('2026-12-15T14:30:00Z')

    const booked = transition(makeRun({ currentStep: 'meeting_proposed' }), {
      type: 'MEETING_BOOKED',
      bookingId: 'bk_1',
      meetingTime: start,
      endAt: end,
      dealId: 'deal_1',
    })
    expect(booked.next.bookingId).toBe('bk_1')
    expect(booked.next.dealId).toBe('deal_1')
    expect(booked.next.nextActionAt?.getTime()).toBe(end.getTime() + 48 * 60 * 60 * 1000)

    const verified = transition(booked.next, { type: 'MEETING_VERIFIED', now })
    expect(verified.next.status).toBe('completed')
    expect(verified.next.currentStep).toBe('meeting_verified')
    expect(verified.next.meetingVerified).toBe(true)
    expect(verified.effects).toContainEqual({
      type: 'CHARGE_OUTCOME',
      outcomeType: 'meeting_verified',
    })
    expect(verified.effects).toContainEqual({ type: 'ADVANCE_DEAL_HELD' })
  })

  it('STEP_TRANSIENT_ERROR backs off 1m -> 5m -> 30m and fails on 4th attempt', () => {
    let state = makeRun({ currentStep: 'send' })

    const e1 = transition(state, { type: 'STEP_TRANSIENT_ERROR', error: 'timeout', now })
    expect(e1.next.status).toBe('active')
    expect(e1.next.attempts).toBe(1)
    expect(e1.next.nextActionAt?.getTime()).toBe(now.getTime() + 60_000)

    state = e1.next
    const e2 = transition(state, { type: 'STEP_TRANSIENT_ERROR', error: 'timeout', now })
    expect(e2.next.attempts).toBe(2)
    expect(e2.next.nextActionAt?.getTime()).toBe(now.getTime() + 5 * 60_000)

    state = e2.next
    const e3 = transition(state, { type: 'STEP_TRANSIENT_ERROR', error: 'timeout', now })
    expect(e3.next.attempts).toBe(3)
    expect(e3.next.nextActionAt?.getTime()).toBe(now.getTime() + 30 * 60_000)

    state = e3.next
    const e4 = transition(state, { type: 'STEP_TRANSIENT_ERROR', error: 'timeout', now })
    expect(e4.next.status).toBe('failed')
    expect(e4.next.currentStep).toBe('failed')
    expect(e4.next.nextActionAt).toBeNull()
  })
})
