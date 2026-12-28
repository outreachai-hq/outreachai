import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { chargeOutcome } from '@/lib/billing'
import { extractLinkedInProfileId } from '@/lib/linkedinAutoReply'
import { buildFallbackColdDraft, generateSafeColdDraft } from './drafter'
import { applyTransition, sendAgentEmailForRun } from './runner'
import { withTimeout } from '@/lib/withTimeout'

const AI_DRAFT_TIMEOUT_MS = 15_000

/** What every outreach helper needs loaded on an AgentRun. */
export const OUTREACH_RUN_INCLUDE = {
  agent: { include: { user: { select: { id: true, name: true } } } },
  lead: true,
} satisfies Prisma.AgentRunInclude

export type OutreachRun = Prisma.AgentRunGetPayload<{ include: typeof OUTREACH_RUN_INCLUDE }>

/** Steps where the first cold email has not gone out yet. */
export const UNSENT_EMAIL_STEPS = new Set(['research', 'draft', 'awaiting_approval', 'send', 'failed'])

/** Runs in these steps already replied, booked or ended: no new cold message on any channel. */
export const ENGAGED_STEPS = new Set([
  'reply_received',
  'classifying',
  'handling_objection',
  'booking',
  'meeting_proposed',
  'meeting_verified',
  'completed',
  'closed',
])

/** Errors that will fail every email from this mailbox, not just one recipient. */
const ACCOUNT_LEVEL_ERROR_RE =
  /auth|credential|password|login|535|534|530|EAUTH|not configured|incomplete|No email sender|quota|daily.*limit|rate limit/i

export async function mirrorOutboundEmailToInbox(opts: {
  userId: string
  leadId: string
  leadFullName: string
  toEmail: string
  subject: string
  body: string
  externalId: string
  now: Date
}) {
  const threadKey = opts.toEmail.toLowerCase()
  const conv = await prisma.conversation.upsert({
    where: {
      userId_channel_emailThreadKey: {
        userId: opts.userId,
        channel: 'email',
        emailThreadKey: threadKey,
      },
    },
    update: {
      participantName: opts.leadFullName,
      participantEmail: opts.toEmail,
      subject: opts.subject,
      leadId: opts.leadId,
      lastSenderIsMe: true,
      unread: false,
      lastMessageAt: opts.now,
      syncedAt: opts.now,
    },
    create: {
      userId: opts.userId,
      channel: 'email',
      emailThreadKey: threadKey,
      participantName: opts.leadFullName,
      participantEmail: opts.toEmail,
      subject: opts.subject,
      leadId: opts.leadId,
      lastSenderIsMe: true,
      unread: false,
      lastMessageAt: opts.now,
      syncedAt: opts.now,
    },
    select: { id: true },
  })

  await prisma.message
    .create({
      data: {
        conversationId: conv.id,
        direction: 'out',
        body: opts.body,
        externalId: opts.externalId,
        sentAt: opts.now,
      },
    })
    .catch(() => {})
}

/** The run's saved draft, or a fresh AI (or template) draft, always with the booking link. */
export async function buildRunEmailDraft(
  r: OutreachRun,
  ctx: { userId: string; meetingUrl: string | null },
): Promise<{ subject: string; body: string }> {
  let subject = r.emailSubject?.trim() || ''
  let emailBody = r.emailBody?.trim() || ''

  if (!subject || !emailBody) {
    const senderName = r.agent.user.name || 'Outreach Team'
    // A slow AI provider gets 15 s; after that the plain template is used, so one
    // draft can't run the request past Vercel's 60 s limit.
    const generated = await withTimeout(
      generateSafeColdDraft({
        userId: ctx.userId,
        offerBrief: r.agent.offerBrief,
        senderName,
        lead: r.lead,
      }),
      AI_DRAFT_TIMEOUT_MS,
      { ok: false as const, draft: null, errors: ['AI draft timed out'] },
    ).catch(() => ({ ok: false as const, draft: null, errors: ['AI draft failed'] }))
    if (generated.ok) {
      subject = generated.draft.subject
      emailBody = generated.draft.body
    } else {
      const fallback = buildFallbackColdDraft({
        offerBrief: r.agent.offerBrief,
        senderName,
        lead: r.lead,
      })
      subject = fallback.subject
      emailBody = fallback.body
    }
  }

  if (ctx.meetingUrl && !emailBody.includes('/meet/')) {
    emailBody = `${emailBody}\n\nP.S. You can also grab a quick 15-min slot directly here: ${ctx.meetingUrl}`
  }

  return { subject, body: emailBody }
}

export type RunEmailResult =
  | { status: 'busy' }
  | { status: 'sent'; subject: string; body: string }
  | { status: 'not_sent'; reason: string; accountLevel: boolean; subject: string; body: string }

/**
 * Sends the first cold email of a run right now (ignoring the send window), moves the
 * run to waiting_reply and mirrors the email into the Unified Inbox. The run is claimed
 * first, so the cron tick or a second click can't send it at the same time.
 */
export async function sendRunEmail(
  r: OutreachRun,
  ctx: { userId: string; meetingUrl: string | null; now: Date },
): Promise<RunEmailResult> {
  const toEmail = r.lead.email?.trim() || ''

  const claimed = await prisma.agentRun.updateMany({
    where: {
      id: r.id,
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
    },
    data: { lockedUntil: new Date(Date.now() + 5 * 60_000) },
  })
  if (claimed.count === 0) return { status: 'busy' }

  let keepLock = false
  const { subject, body: emailBody } = await buildRunEmailDraft(r, ctx)

  try {
    const sendRes = await sendAgentEmailForRun({
      runId: r.id,
      userId: ctx.userId,
      emailAccountId: r.agent.emailAccountId,
      timezone: r.agent.timezone || 'Asia/Kolkata',
      companyAddress: r.agent.companyAddress,
      to: toEmail,
      leadId: r.lead.id,
      subject,
      body: emailBody,
      ignoreSendWindow: true,
    })

    if ('sent' in sendRes && sendRes.sent) {
      keepLock = true // applyTransition below clears the lock

      await applyTransition(
        { ...r, emailSubject: subject, emailBody, completedAt: null },
        { type: 'EMAIL_SENT', messageId: sendRes.messageId, now: ctx.now },
        { userId: ctx.userId, leadEmail: toEmail },
      )

      await prisma.draftMessage
        .updateMany({
          where: { agentRunId: r.id, status: 'pending' },
          data: { status: 'sent' },
        })
        .catch(() => {})

      await prisma.agentEvent
        .create({
          data: {
            agentRunId: r.id,
            type: 'direct_blast_email_sent',
            payload: { to: toEmail, subject },
          },
        })
        .catch(() => {})

      const fullName = `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail
      await mirrorOutboundEmailToInbox({
        userId: ctx.userId,
        leadId: r.lead.id,
        leadFullName: fullName,
        toEmail,
        subject,
        body: emailBody,
        externalId: sendRes.messageId,
        now: ctx.now,
      })
      return { status: 'sent', subject, body: emailBody }
    }

    const suppressed = 'skippedReason' in sendRes && sendRes.skippedReason === 'suppressed'
    return {
      status: 'not_sent',
      reason: suppressed
        ? `${toEmail}: unsubscribed, not sent`
        : `${toEmail}: mailbox daily limit reached, try again tomorrow`,
      accountLevel: !suppressed,
      subject,
      body: emailBody,
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'SMTP send failed'
    return {
      status: 'not_sent',
      reason: `${toEmail}: ${message}`,
      accountLevel: ACCOUNT_LEVEL_ERROR_RE.test(message),
      subject,
      body: emailBody,
    }
  } finally {
    if (!keepLock) {
      await prisma.agentRun
        .update({ where: { id: r.id }, data: { lockedUntil: null } })
        .catch(() => {})
    }
  }
}

export type UnlockRunResult =
  | {
      ok: true
      duplicate: boolean
      chargedCents: number
      outcomeId: string | null
      balanceAfterCents: number | null
    }
  | { ok: false; insufficient: true }

/**
 * Charges the contact unlock for a run (idempotent per run) and saves the person into
 * CRM Contacts, keyed by their LinkedIn profile when there is one so a later LinkedIn
 * request reuses the same contact instead of creating a second one.
 */
export async function unlockRunContact(opts: {
  userId: string
  run: {
    id: string
    agentId: string
    lead: {
      id: string
      firstName: string
      lastName: string | null
      email: string | null
      company: string | null
      headline: string | null
      linkedinUrl: string | null
    }
  }
  source?: string
}): Promise<UnlockRunResult> {
  const { userId, run } = opts
  const charged = await chargeOutcome(userId, run.id, 'contact_unlocked')
  if (!charged.ok) return { ok: false, insufficient: true }

  const chargedCents = ('chargedCents' in charged ? charged.chargedCents : 0) ?? 0
  if (chargedCents > 0) {
    await Promise.all([
      prisma.bookedAgent.update({
        where: { id: run.agentId },
        data: { totalSpent: { increment: chargedCents / 100 } },
      }),
      prisma.agentEvent.create({
        data: {
          agentRunId: run.id,
          type: 'contact_unlocked',
          payload: { chargedCents, source: opts.source ?? 'contact_escrow_buyout' },
        },
      }),
    ])
  }

  // Sync the unlocked contact into CRM Contacts so the user can manage them directly.
  const profileId = extractLinkedInProfileId(run.lead.linkedinUrl) ?? `unlocked-${run.lead.id}`
  try {
    const existing = await prisma.contact.findFirst({ where: { userId, profileId }, select: { id: true } })
    if (!existing) {
      const fullName = `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim()
      await prisma.contact.create({
        data: {
          userId,
          profileId,
          name: fullName || 'Unlocked Prospect',
          email: run.lead.email,
          company: run.lead.company,
          headline: run.lead.headline,
          linkedinUrl: run.lead.linkedinUrl,
          status: 'sent',
        },
      })
    }
  } catch {
    // The unlock itself succeeded; a CRM sync failure must not undo it.
  }

  return {
    ok: true,
    duplicate: 'duplicate' in charged && Boolean(charged.duplicate),
    chargedCents,
    outcomeId: 'outcomeId' in charged ? (charged.outcomeId ?? null) : null,
    balanceAfterCents: 'balanceAfterCents' in charged ? (charged.balanceAfterCents ?? null) : null,
  }
}
