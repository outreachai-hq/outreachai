// Pure finite-state machine for Booked AgentRun transitions.
// ZERO database or network I/O here — handlers inspect returned `next` and `effects`.

export type RunStep =
  | 'research'
  | 'draft'
  | 'awaiting_approval'
  | 'send'
  | 'waiting_reply'
  | 'reply_received'
  | 'classifying'
  | 'handling_objection'
  | 'booking'
  | 'meeting_proposed'
  | 'meeting_verified'
  | 'completed'
  | 'closed'
  | 'failed'

export type RunStatus = 'active' | 'paused' | 'completed' | 'failed'

export type ReplyLabel =
  | 'interested'
  | 'objection'
  | 'question'
  | 'not_interested'
  | 'out_of_office'
  | 'other'

export interface MachineRunState {
  id: string
  status: RunStatus
  currentStep: RunStep
  nextActionAt: Date | null
  attempts: number
  followUpsSent: number
  rebuttalsSent: number
  lastMessageId: string | null
  bookingId: string | null
  dealId: string | null
  emailSubject: string | null
  emailBody: string | null
  replyBody: string | null
  replyClass: string | null
  meetingTime: Date | null
  meetingVerified: boolean
  completedAt: Date | null
  error: string | null
}

export type MachineEvent =
  | { type: 'RESEARCH_PASSED'; now: Date }
  | { type: 'RESEARCH_SKIPPED'; reason: string; now: Date }
  | { type: 'DRAFT_CREATED'; subject: string; body: string; mode: 'approve' | 'autopilot'; now: Date }
  | { type: 'DRAFT_HUMAN_REVIEW'; subject?: string; body?: string; reason: string }
  | { type: 'DRAFT_REJECTED'; now: Date }
  | { type: 'EMAIL_SENT'; messageId: string; now: Date }
  | { type: 'WAIT_WINDOW'; retryAt: Date }
  | { type: 'FOLLOW_UP_DUE'; messageId?: string; now: Date }
  | { type: 'REPLY_DETECTED'; replyBody: string; now: Date }
  | { type: 'REPLY_CLASSIFIED'; label: ReplyLabel; confidence: number; now: Date }
  | { type: 'REBUTTAL_SENT'; messageId: string; now: Date }
  | { type: 'MEETING_LINK_SENT'; messageId: string; now: Date }
  | { type: 'MEETING_BOOKED'; bookingId: string; meetingTime: Date; endAt: Date; dealId?: string | null }
  | { type: 'MEETING_VERIFIED'; now: Date }
  | { type: 'MEETING_CANCELED_OR_DISPUTED'; reason: string; now: Date }
  | { type: 'STEP_TRANSIENT_ERROR'; error: string; now: Date }
  | { type: 'PAUSE'; reason: string }
  | { type: 'RESUME'; now: Date }

export type MachineEffect =
  | { type: 'LOG_EVENT'; eventType: string; payload?: Record<string, unknown> }
  | { type: 'CHARGE_OUTCOME'; outcomeType: 'positive_reply' | 'meeting_verified' }
  | { type: 'CREATE_HUMAN_REVIEW_DRAFT'; subject?: string; body?: string; reason: string }
  | { type: 'CREATE_ESCALATION_TASK'; title: string; notes: string }
  | { type: 'SUPPRESS_EMAIL'; reason: string }
  | { type: 'ADVANCE_DEAL_HELD' }

export interface TransitionOutput {
  next: MachineRunState
  effects: MachineEffect[]
}

const BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000] as const
const MAX_ATTEMPTS = 4
const MAX_REBUTTALS = 2
const MAX_FOLLOWUPS = 2
const POSITIVE_REPLY_CONFIDENCE_CUTOFF = 0.8
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000

/** Adds N business days (skipping Saturday & Sunday). */
export function addWorkingDays(from: Date, workingDays: number): Date {
  const result = new Date(from.getTime())
  let remaining = Math.max(0, workingDays)
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1)
    const day = result.getUTCDay()
    if (day !== 0 && day !== 6) remaining--
  }
  return result
}

export function transition(run: MachineRunState, event: MachineEvent): TransitionOutput {
  const base: MachineRunState = { ...run }

  switch (event.type) {
    case 'RESEARCH_PASSED': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'draft',
          nextActionAt: event.now,
          attempts: 0,
          error: null,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'research_passed' }],
      }
    }

    case 'RESEARCH_SKIPPED': {
      return {
        next: {
          ...base,
          status: 'completed',
          currentStep: 'closed',
          nextActionAt: null,
          completedAt: event.now,
          error: event.reason,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'research_skipped', payload: { reason: event.reason } }],
      }
    }

    case 'DRAFT_CREATED': {
      const auto = event.mode === 'autopilot'
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: auto ? 'send' : 'awaiting_approval',
          emailSubject: event.subject,
          emailBody: event.body,
          nextActionAt: auto ? event.now : null,
          attempts: 0,
          error: null,
        },
        effects: [
          {
            type: 'LOG_EVENT',
            eventType: auto ? 'draft_ready_autopilot' : 'draft_awaiting_approval',
            payload: { subject: event.subject },
          },
        ],
      }
    }

    case 'DRAFT_HUMAN_REVIEW': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'awaiting_approval',
          emailSubject: event.subject ?? base.emailSubject,
          emailBody: event.body ?? base.emailBody,
          nextActionAt: null,
          error: event.reason,
        },
        effects: [
          {
            type: 'CREATE_HUMAN_REVIEW_DRAFT',
            subject: event.subject,
            body: event.body,
            reason: event.reason,
          },
          { type: 'LOG_EVENT', eventType: 'draft_escalated_review', payload: { reason: event.reason } },
        ],
      }
    }

    case 'DRAFT_REJECTED': {
      return {
        next: {
          ...base,
          status: 'completed',
          currentStep: 'closed',
          nextActionAt: null,
          completedAt: event.now,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'draft_rejected' }],
      }
    }

    case 'EMAIL_SENT': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'waiting_reply',
          lastMessageId: event.messageId,
          nextActionAt: addWorkingDays(event.now, 3),
          attempts: 0,
          error: null,
        },
        effects: [
          { type: 'LOG_EVENT', eventType: 'email_sent', payload: { messageId: event.messageId } },
        ],
      }
    }

    case 'WAIT_WINDOW': {
      return {
        next: {
          ...base,
          status: 'active',
          // A deferred follow-up must stay a follow-up: moving it to 'send'
          // would re-send the original cold email as a fresh, unthreaded message.
          currentStep: base.currentStep === 'waiting_reply' ? 'waiting_reply' : 'send',
          nextActionAt: event.retryAt,
        },
        effects: [
          {
            type: 'LOG_EVENT',
            eventType: 'deferred_send_window',
            payload: { retryAt: event.retryAt.toISOString() },
          },
        ],
      }
    }

    case 'FOLLOW_UP_DUE': {
      if (base.followUpsSent >= MAX_FOLLOWUPS) {
        return {
          next: {
            ...base,
            status: 'completed',
            currentStep: 'closed',
            nextActionAt: null,
            completedAt: event.now,
          },
          effects: [{ type: 'LOG_EVENT', eventType: 'sequence_exhausted_closed' }],
        }
      }
      const nextCount = base.followUpsSent + 1
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'waiting_reply',
          followUpsSent: nextCount,
          lastMessageId: event.messageId ?? base.lastMessageId,
          nextActionAt: addWorkingDays(event.now, 4),
          attempts: 0,
          error: null,
        },
        effects: [
          { type: 'LOG_EVENT', eventType: 'followup_sent', payload: { number: nextCount } },
        ],
      }
    }

    case 'REPLY_DETECTED': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'classifying',
          replyBody: event.replyBody,
          nextActionAt: event.now,
          attempts: 0,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'reply_detected' }],
      }
    }

    case 'REPLY_CLASSIFIED': {
      if (event.label === 'out_of_office') {
        return {
          next: {
            ...base,
            status: 'completed',
            currentStep: 'closed',
            replyClass: event.label,
            nextActionAt: null,
            completedAt: event.now,
          },
          effects: [{ type: 'LOG_EVENT', eventType: 'reply_out_of_office_closed' }],
        }
      }

      if (event.label === 'not_interested') {
        return {
          next: {
            ...base,
            status: 'completed',
            currentStep: 'closed',
            replyClass: event.label,
            nextActionAt: null,
            completedAt: event.now,
          },
          effects: [
            { type: 'SUPPRESS_EMAIL', reason: 'not_interested' },
            { type: 'LOG_EVENT', eventType: 'reply_not_interested_closed' },
          ],
        }
      }

      if (event.label === 'interested') {
        if (event.confidence >= POSITIVE_REPLY_CONFIDENCE_CUTOFF) {
          return {
            next: {
              ...base,
              status: 'active',
              currentStep: 'booking',
              replyClass: event.label,
              nextActionAt: event.now,
              attempts: 0,
            },
            effects: [
              { type: 'CHARGE_OUTCOME', outcomeType: 'positive_reply' },
              {
                type: 'LOG_EVENT',
                eventType: 'reply_classified',
                payload: { label: event.label, confidence: event.confidence },
              },
            ],
          }
        }
        return {
          next: {
            ...base,
            status: 'paused',
            currentStep: 'booking',
            replyClass: event.label,
            nextActionAt: null,
          },
          effects: [
            {
              type: 'CREATE_ESCALATION_TASK',
              title: 'Review low-confidence interested reply',
              notes: `Classifier confidence ${event.confidence.toFixed(2)} < ${POSITIVE_REPLY_CONFIDENCE_CUTOFF}. Confirm to charge & send booking link.`,
            },
            {
              type: 'LOG_EVENT',
              eventType: 'reply_low_confidence_review',
              payload: { label: event.label, confidence: event.confidence },
            },
          ],
        }
      }

      if (event.label === 'objection' || event.label === 'question') {
        if (base.rebuttalsSent < MAX_REBUTTALS) {
          return {
            next: {
              ...base,
              status: 'active',
              currentStep: 'handling_objection',
              replyClass: event.label,
              rebuttalsSent: base.rebuttalsSent + 1,
              nextActionAt: event.now,
              attempts: 0,
            },
            effects: [
              {
                type: 'LOG_EVENT',
                eventType: 'reply_classified',
                payload: { label: event.label, confidence: event.confidence },
              },
            ],
          }
        }
        return {
          next: {
            ...base,
            status: 'completed',
            currentStep: 'closed',
            replyClass: event.label,
            nextActionAt: null,
            completedAt: event.now,
          },
          effects: [
            {
              type: 'CREATE_ESCALATION_TASK',
              title: 'Max AI rebuttals reached — human handoff',
              notes: `Thread reached ${MAX_REBUTTALS} rebuttals on "${event.label}". Review reply and respond manually.`,
            },
            { type: 'LOG_EVENT', eventType: 'max_rebuttals_escalated' },
          ],
        }
      }

      // 'other' / ambiguous -> human review
      return {
        next: {
          ...base,
          status: 'paused',
          replyClass: event.label,
          nextActionAt: null,
        },
        effects: [
          {
            type: 'CREATE_ESCALATION_TASK',
            title: 'Ambiguous reply needs human review',
            notes: 'AI classifier labeled this reply "other". Review in Inbox before responding.',
          },
          {
            type: 'LOG_EVENT',
            eventType: 'reply_escalated_other',
            payload: { confidence: event.confidence },
          },
        ],
      }
    }

    case 'REBUTTAL_SENT': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'waiting_reply',
          lastMessageId: event.messageId,
          nextActionAt: addWorkingDays(event.now, 3),
          attempts: 0,
        },
        effects: [
          { type: 'LOG_EVENT', eventType: 'rebuttal_sent', payload: { messageId: event.messageId } },
        ],
      }
    }

    case 'MEETING_LINK_SENT': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'meeting_proposed',
          lastMessageId: event.messageId,
          nextActionAt: addWorkingDays(event.now, 4),
          attempts: 0,
        },
        effects: [
          { type: 'LOG_EVENT', eventType: 'meeting_link_sent', payload: { messageId: event.messageId } },
        ],
      }
    }

    case 'MEETING_BOOKED': {
      return {
        next: {
          ...base,
          status: 'active',
          currentStep: 'meeting_proposed',
          bookingId: event.bookingId,
          dealId: event.dealId ?? base.dealId,
          meetingTime: event.meetingTime,
          nextActionAt: new Date(event.endAt.getTime() + FORTY_EIGHT_HOURS_MS),
          attempts: 0,
        },
        effects: [
          {
            type: 'LOG_EVENT',
            eventType: 'meeting_booked',
            payload: { bookingId: event.bookingId, meetingTime: event.meetingTime.toISOString() },
          },
        ],
      }
    }

    case 'MEETING_VERIFIED': {
      return {
        next: {
          ...base,
          status: 'completed',
          currentStep: 'meeting_verified',
          meetingVerified: true,
          nextActionAt: null,
          completedAt: event.now,
        },
        effects: [
          { type: 'CHARGE_OUTCOME', outcomeType: 'meeting_verified' },
          { type: 'ADVANCE_DEAL_HELD' },
          { type: 'LOG_EVENT', eventType: 'meeting_verified' },
        ],
      }
    }

    case 'MEETING_CANCELED_OR_DISPUTED': {
      return {
        next: {
          ...base,
          status: 'completed',
          currentStep: 'closed',
          meetingVerified: false,
          nextActionAt: null,
          completedAt: event.now,
          error: event.reason,
        },
        effects: [
          {
            type: 'LOG_EVENT',
            eventType: 'meeting_canceled_or_disputed',
            payload: { reason: event.reason },
          },
        ],
      }
    }

    case 'STEP_TRANSIENT_ERROR': {
      const nextAttempts = base.attempts + 1
      if (nextAttempts >= MAX_ATTEMPTS) {
        return {
          next: {
            ...base,
            status: 'failed',
            currentStep: 'failed',
            attempts: nextAttempts,
            nextActionAt: null,
            completedAt: event.now,
            error: event.error,
          },
          effects: [
            {
              type: 'LOG_EVENT',
              eventType: 'run_failed',
              // failedStep lets a manual retry resume where the run broke instead of guessing.
              payload: { attempts: nextAttempts, error: event.error, failedStep: base.currentStep },
            },
          ],
        }
      }
      const delay = BACKOFF_MS[Math.min(nextAttempts - 1, BACKOFF_MS.length - 1)]
      return {
        next: {
          ...base,
          status: 'active',
          attempts: nextAttempts,
          nextActionAt: new Date(event.now.getTime() + delay),
          error: event.error,
        },
        effects: [
          {
            type: 'LOG_EVENT',
            eventType: 'step_retry_scheduled',
            payload: { attempts: nextAttempts, delayMs: delay, error: event.error },
          },
        ],
      }
    }

    case 'PAUSE': {
      return {
        next: {
          ...base,
          status: 'paused',
          nextActionAt: null,
          error: event.reason,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'run_paused', payload: { reason: event.reason } }],
      }
    }

    case 'RESUME': {
      return {
        next: {
          ...base,
          status: 'active',
          nextActionAt: event.now,
          error: null,
        },
        effects: [{ type: 'LOG_EVENT', eventType: 'run_resumed' }],
      }
    }
  }
}
