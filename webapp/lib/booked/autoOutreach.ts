import { prisma } from '@/lib/prisma'
import { isStripeConfigured, syncPendingMeterEvents } from '@/lib/billing'
import { ensureUserMeetingUrl } from '@/lib/linkedinAutoReply'
import { ONE_CLICK_DEFAULT_CONNECT_TEMPLATE } from '@/lib/linkedinAutopilotClient'
import { queueLinkedInActions, type QueuedLinkedInItem } from '@/lib/linkedinQueue'
import { isRunContactUnlocked } from './contactEscrow'
import {
  ENGAGED_STEPS,
  OUTREACH_RUN_INCLUDE,
  UNSENT_EMAIL_STEPS,
  sendRunEmail,
  unlockRunContact,
  type OutreachRun,
} from './outreach'

export interface AutoOutreachResult {
  /** Leads unlocked (charged) in this pass. */
  unlocked: number
  unlockedCents: number
  /** Leads left locked because the credit balance ran out. */
  lockedNoCredits: number
  emailsSent: number
  /** Leads whose first email is still to go out (time ran out, or the mailbox stopped). */
  emailsLeft: number
  emailErrors: string[]
  emailNeedsSetup: boolean
  whatsappQueued: number
  /** Leads with a number that got no WhatsApp because no WhatsApp phone is connected. */
  whatsappNotConnected: number
  whatsappError: string | null
  linkedinQueued: number
  linkedinItems: QueuedLinkedInItem[]
  /** True when the time budget ran out before every lead was handled: call again. */
  more: boolean
}

// Agent leads are messaged through these paced, opt-out-aware WhatsApp broadcasts.
const WA_DAILY_CAP = 50
const WA_MIN_GAP_SEC = 20
const WA_MAX_GAP_SEC = 45
/** Browser-side connection request failures are retried on later runs, this many tries in total. */
export const MAX_LINKEDIN_CONNECT_ATTEMPTS = 3

/** First sentence(s) of the offer brief, short enough for a WhatsApp opener. */
function shortOffer(text: string, max = 220): string {
  // Braces would be read as {spin|tax} or template variables by the broadcast renderer.
  const clean = text.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  if (end > 60) return cut.slice(0, end + 1)
  return `${cut.slice(0, cut.lastIndexOf(' ')).trim()}…`
}

export function buildAgentWhatsAppTemplate(opts: {
  senderName: string
  offerBrief: string
  meetingUrl: string | null
}): string {
  const sender = opts.senderName.replace(/[{}]/g, '').trim() || 'our team'
  const lines = [`Hi {{firstName}}, this is ${sender}. ${shortOffer(opts.offerBrief)}`]
  if (opts.meetingUrl) lines.push(`If it's worth a quick chat, pick a 15-min slot here: ${opts.meetingUrl}`)
  lines.push(`(Reply STOP and I won't message again.)`)
  return lines.join('\n\n')
}

async function isWhatsAppConnected(userId: string): Promise<boolean> {
  const wa = await import('@/lib/whatsapp')
  const org = await wa.ensureUserWaOrg(userId)
  const phones = await wa.getAllPhonesMerged(org.id)
  return phones.some((p) => (p as { wa_state?: string }).wa_state === 'CONNECTED')
}

/**
 * The automatic part of Run Now, for every lead the agent has found:
 * 1. unlock the contact (charges credits; stops when the balance runs out),
 * 2. queue a WhatsApp message for leads with a number (paced broadcast, connected phone only),
 * 3. queue a LinkedIn connection request (sent by the Chrome extension),
 * 4. send the first cold email.
 * Each step skips leads already contacted on that channel, so calling it again is safe.
 */
export async function runAutoOutreach(opts: {
  userId: string
  agentId: string
  origin: string
  deadlineMs: number
}): Promise<AutoOutreachResult> {
  const { userId, agentId } = opts
  const result: AutoOutreachResult = {
    unlocked: 0,
    unlockedCents: 0,
    lockedNoCredits: 0,
    emailsSent: 0,
    emailsLeft: 0,
    emailErrors: [],
    emailNeedsSetup: false,
    whatsappQueued: 0,
    whatsappNotConnected: 0,
    whatsappError: null,
    linkedinQueued: 0,
    linkedinItems: [],
    more: false,
  }

  const runs = await prisma.agentRun.findMany({
    where: { agentId, agent: { userId }, status: { in: ['active', 'failed'] } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { ...OUTREACH_RUN_INCLUDE, outcomes: { select: { type: true, status: true } } },
  })
  if (runs.length === 0) return result

  // 1. Unlock every lead that is still locked.
  const unlockedRuns: OutreachRun[] = []
  let outOfCredits = false
  for (const r of runs) {
    if (isRunContactUnlocked(r)) {
      unlockedRuns.push(r)
      continue
    }
    if (outOfCredits) {
      result.lockedNoCredits++
      continue
    }
    if (Date.now() > opts.deadlineMs) {
      result.more = true
      continue
    }
    const unlock = await unlockRunContact({ userId, run: r, source: 'run_now_auto_unlock' })
    if (!unlock.ok) {
      outOfCredits = true
      result.lockedNoCredits++
      continue
    }
    if (!unlock.duplicate) {
      result.unlocked++
      result.unlockedCents += unlock.chargedCents
    }
    unlockedRuns.push(r)
  }
  if (result.unlocked > 0 && isStripeConfigured()) {
    await syncPendingMeterEvents().catch(() => null)
  }

  const reachable = unlockedRuns.filter((r) => !ENGAGED_STEPS.has(r.currentStep))
  const meeting = await ensureUserMeetingUrl(userId, opts.origin)

  // 2. WhatsApp, only for leads whose number we found and who haven't had one yet.
  const withPhone = reachable.filter((r) => Boolean(r.lead.phone?.trim()))
  if (withPhone.length > 0) {
    const [sentEvents, queuedRows] = await Promise.all([
      prisma.agentEvent.findMany({
        where: { agentRunId: { in: withPhone.map((r) => r.id) }, type: 'whatsapp_sent' },
        select: { agentRunId: true },
      }),
      prisma.wa_broadcast_recipient.findMany({
        where: { leadId: { in: withPhone.map((r) => r.lead.id) } },
        select: { leadId: true },
      }),
    ])
    const sentRunIds = new Set(sentEvents.map((e) => e.agentRunId))
    const queuedLeadIds = new Set(queuedRows.map((q) => q.leadId))
    const fresh = withPhone.filter((r) => !sentRunIds.has(r.id) && !queuedLeadIds.has(r.lead.id))

    if (fresh.length > 0) {
      if (!(await isWhatsAppConnected(userId))) {
        result.whatsappNotConnected = fresh.length
      } else {
        const wa = await import('@/lib/whatsapp')
        const countryCode = await wa.getUserWaCountryCode(userId)
        const agent = fresh[0].agent
        try {
          const broadcast = await wa.waBroadcastService.createBroadcast({
            userId,
            name: `Automate Agent · ${new Date().toISOString().slice(0, 10)}`,
            templateBody: buildAgentWhatsAppTemplate({
              senderName: agent.user.name || '',
              offerBrief: agent.offerBrief,
              meetingUrl: meeting.url,
            }),
            manualPhones: fresh.map((r) => ({
              // Numbers saved without a country code get the user's own one.
              phone: wa.normalizeWhatsAppDigits(r.lead.phone, countryCode) ?? r.lead.phone ?? '',
              firstName: r.lead.firstName,
              lastName: r.lead.lastName ?? undefined,
              company: r.lead.company ?? undefined,
              leadId: r.lead.id,
            })),
            dailyCap: WA_DAILY_CAP,
            minJitterSec: WA_MIN_GAP_SEC,
            maxJitterSec: WA_MAX_GAP_SEC,
          })
          result.whatsappQueued = broadcast.totalRecipients
          const queued = await prisma.wa_broadcast_recipient.findMany({
            where: { broadcastId: broadcast.id },
            select: { leadId: true },
          })
          const queuedIds = new Set(queued.map((q) => q.leadId))
          const events = fresh
            .filter((r) => queuedIds.has(r.lead.id))
            .map((r) => ({
              agentRunId: r.id,
              type: 'whatsapp_queued',
              payload: { broadcastId: broadcast.id },
            }))
          if (events.length > 0) await prisma.agentEvent.createMany({ data: events }).catch(() => {})
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Could not queue WhatsApp messages'
          result.whatsappError = /No valid WhatsApp numbers/i.test(message)
            ? 'The numbers we found are not valid WhatsApp numbers.'
            : message
        }
      }
    }
  }

  // 3. LinkedIn connection requests (never DMs), once per lead. A request that
  //    failed in the browser (page didn't load, window hidden, weekly limit) is
  //    tried again on the next run, up to MAX_LINKEDIN_CONNECT_ATTEMPTS times.
  const withLinkedIn = reachable.filter((r) => Boolean(r.lead.linkedinUrl))
  if (withLinkedIn.length > 0) {
    const earlier = await prisma.linkedInAction.findMany({
      where: {
        userId,
        actionType: 'connection_request',
        leadId: { in: withLinkedIn.map((r) => r.lead.id) },
      },
      select: { leadId: true, status: true },
    })
    const failedAttempts = new Map<string, number>()
    const requested = new Set<string | null>()
    for (const a of earlier) {
      if (a.status === 'failed') {
        const n = (failedAttempts.get(a.leadId ?? '') ?? 0) + 1
        failedAttempts.set(a.leadId ?? '', n)
        if (n >= MAX_LINKEDIN_CONNECT_ATTEMPTS) requested.add(a.leadId)
      } else {
        requested.add(a.leadId)
      }
    }
    const leadIds = Array.from(
      new Set(withLinkedIn.map((r) => r.lead.id).filter((id) => !requested.has(id))),
    )
    if (leadIds.length > 0) {
      const li = await queueLinkedInActions({
        userId,
        leadIds,
        actionType: 'connection_request',
        messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
        origin: opts.origin,
      })
      result.linkedinItems = li.queuedItems
      result.linkedinQueued = li.queuedItems.length
    }
  }

  // 4. First cold email, last because it is the slowest step; a later pass picks up the rest.
  const emailRuns = reachable.filter(
    (r) => Boolean(r.lead.email?.trim()) && UNSENT_EMAIL_STEPS.has(r.currentStep) && !r.lastMessageId,
  )
  if (emailRuns.length > 0) {
    const accountCount = await prisma.emailAccount.count({ where: { userId } })
    if (accountCount === 0) {
      result.emailNeedsSetup = true
      result.emailsLeft = emailRuns.length
    } else {
      const alreadyEmailed = new Set(
        (
          await prisma.emailMessage.findMany({
            where: { agentRunId: { in: emailRuns.map((r) => r.id) } },
            select: { agentRunId: true },
            distinct: ['agentRunId'],
          })
        ).map((m) => m.agentRunId),
      )
      const now = new Date()
      let mailboxStopped = false
      for (const r of emailRuns) {
        if (alreadyEmailed.has(r.id)) continue
        if (mailboxStopped) {
          result.emailsLeft++
          continue
        }
        if (Date.now() > opts.deadlineMs) {
          result.emailsLeft++
          result.more = true
          continue
        }
        const sent = await sendRunEmail(r, { userId, meetingUrl: meeting.url, now })
        if (sent.status === 'sent') {
          result.emailsSent++
        } else if (sent.status === 'busy') {
          // Another process (the background tick) is sending this one right now.
          result.emailsLeft++
        } else {
          result.emailErrors.push(sent.reason)
          if (sent.accountLevel) {
            // Every further email from this mailbox would fail the same way.
            mailboxStopped = true
          }
        }
      }
    }
  }

  result.emailErrors = result.emailErrors.slice(0, 5)
  return result
}
