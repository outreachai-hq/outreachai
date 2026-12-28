import type { Prisma } from '@prisma/client'
import * as Sentry from '@sentry/nextjs'
import { Resend } from 'resend'
import { prisma } from '../prisma'
// PAYMENTS OFF: PRICE_CENTS was imported here too
import { chargeOutcome } from '../billing'
import { buildAgentMessageId, sendViaAccount } from '../email/transport'
import { enrichLeadFree } from '../freeEnrichment'
import { scoreLeadAgainstICP } from '../linkedinScoring'
import { extractProfileFromSnippet, searchExaForLeads } from '../mcporter'
import { buildQueryShards, cleanProspectText, normalizeProfileUrl } from '../prospectShards'
import { suppressAcrossUsers } from '../suppression'
import { isWithinSendWindow, startOfTodayInTz } from '../timezone'
import { Activity } from '../activity'
import { generateSafeColdDraft } from './drafter'
import { createBookingRunToken, createUnsubscribeToken } from './tokens'
import {
  buildBookingProposalEmail,
  classifyReplyV2,
  generateObjectionRebuttal,
} from './classifier'
import {
  type MachineEffect,
  type MachineEvent,
  type MachineRunState,
  type RunStatus,
  type RunStep,
  transition,
} from './machine'
import { withTimeout } from '../withTimeout'

/** Longest a single outside call (search, email check) may take during lead research. */
const STEP_TIMEOUT_MS = 12_000

export interface RunnerRunRecord {
  id: string
  agentId: string
  leadId: string
  status: string
  currentStep: string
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
  agent: {
    id: string
    userId: string
    mode?: string
    emailAccountId?: string | null
    meetingPageId?: string | null
    offerBrief?: string
    companyAddress?: string | null
    timezone?: string
    autoWinDeal?: boolean
    status?: string
    minScore?: number
    dailyNewLeads?: number
    monthlyBudgetCents?: number | null
    targetRole?: string
    targetRegion?: string
    targetKeywords?: string[]
  }
  lead: {
    id: string
    firstName: string
    lastName?: string | null
    email: string | null
  }
}

export function isBookedEnabled(): boolean {
  return process.env.BOOKED_ENABLED !== 'false'
}

/**
 * Locks and returns runs whose next action is due. `manual` (Run Now for one agent) also
 * claims runs of a paused agent: the click is the user's own go-ahead for this one pass.
 */
export async function claimDueRuns(
  limit = 25,
  agentId?: string,
  opts: { manual?: boolean } = {},
): Promise<string[]> {
  if (!isBookedEnabled()) return []

  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)))
  const rows = agentId && opts.manual
    ? await prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE "AgentRun"
        SET "lockedUntil" = now() + interval '3 minutes'
        WHERE id IN (
          SELECT r.id
          FROM "AgentRun" r
          WHERE r."agentId" = ${agentId}
            AND r.status = 'active'
            AND r."nextActionAt" <= now()
            AND (r."lockedUntil" IS NULL OR r."lockedUntil" < now())
          ORDER BY r."nextActionAt" ASC
          LIMIT ${safeLimit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id;
      `
    : agentId
    ? await prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE "AgentRun"
        SET "lockedUntil" = now() + interval '3 minutes'
        WHERE id IN (
          SELECT r.id
          FROM "AgentRun" r
          JOIN "BookedAgent" a ON a.id = r."agentId"
          WHERE r."agentId" = ${agentId}
            AND r.status = 'active'
            AND a.status = 'running'
            AND r."nextActionAt" <= now()
            AND (r."lockedUntil" IS NULL OR r."lockedUntil" < now())
          ORDER BY r."nextActionAt" ASC
          LIMIT ${safeLimit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id;
      `
    : await prisma.$queryRaw<Array<{ id: string }>>`
        UPDATE "AgentRun"
        SET "lockedUntil" = now() + interval '3 minutes'
        WHERE id IN (
          SELECT r.id
          FROM "AgentRun" r
          JOIN "BookedAgent" a ON a.id = r."agentId"
          WHERE r.status = 'active'
            AND a.status = 'running'
            AND r."nextActionAt" <= now()
            AND (r."lockedUntil" IS NULL OR r."lockedUntil" < now())
          ORDER BY r."nextActionAt" ASC
          LIMIT ${safeLimit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id;
      `

  return rows.map((r) => r.id)
}

async function notifyAgentPaused(userId: string, reason: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true, lowBalanceWarnedAt: true },
  })
  if (!user) return

  // Only notify once per 24h window to avoid inbox spam on every cron tick.
  const recentAlert =
    user.lowBalanceWarnedAt && Date.now() - user.lowBalanceWarnedAt.getTime() < 24 * 60 * 60 * 1000
  if (recentAlert) return

  await prisma.user.update({
    where: { id: userId },
    data: { lowBalanceWarnedAt: new Date() },
  })

  if (!process.env.RESEND_API_KEY) return
  try {
    const resend = new Resend(process.env.RESEND_API_KEY)
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://outreachai.in'
    await resend.emails.send({
      from: 'OutreachAI <noreply@outreachai.in>',
      to: user.email,
      subject: 'Your Booked Sales Agent has been paused',
      html: `<p>Hi ${user.name || 'there'},</p><p>Your Booked AI Sales Agent was paused because: <strong>${reason}</strong>.</p><p><a href="${appUrl}/booked">Open your agent</a> to resume right where it left off.</p>`,
    })
  } catch (err) {
    console.error('[booked] Failed sending pause alert email:', err)
  }
}

export async function pauseAgent(
  agentId: string,
  userId: string,
  status: 'paused' | 'out_of_credits',
  reason: string,
) {
  await prisma.bookedAgent.update({
    where: { id: agentId },
    data: { status, pausedReason: reason },
  })
  if (status === 'out_of_credits' || reason.toLowerCase().includes('bounce')) {
    await notifyAgentPaused(userId, reason)
  }
}

async function checkAgentGates(
  agent: {
    id: string
    userId: string
    status: string
    monthlyBudgetCents: number | null
    user: { creditBalanceCents: number; bookedEnabled: boolean }
  },
  opts: { manual?: boolean } = {},
): Promise<boolean> {
  // A manual Run Now works on a paused agent too; budget and bounce gates still apply.
  if (agent.status !== 'running' && !opts.manual) return false

  if (process.env.BOOKED_ALLOWLIST_ONLY === 'true' && !agent.user.bookedEnabled) {
    return false
  }

  // Monthly budget cap check
  // PAYMENTS OFF: no spend, so no monthly spend cap
  // if (agent.monthlyBudgetCents !== null) {
  //   const monthStart = new Date()
  //   monthStart.setUTCDate(1)
  //   monthStart.setUTCHours(0, 0, 0, 0)
  //   const agg = await prisma.outcome.aggregate({
  //     where: { userId: agent.userId, status: 'charged', createdAt: { gte: monthStart } },
  //     _sum: { amountCents: true },
  //   })
  //   const spentThisMonth = agg._sum.amountCents ?? 0
  //   if (spentThisMonth >= agent.monthlyBudgetCents) {
  //     await pauseAgent(agent.id, agent.userId, 'paused', 'Monthly budget cap reached')
  //     return false
  //   }
  // }

  // Bounce safety gate (>3% over recent 50 sends when sample >= 20)
  const recentEmails = await prisma.emailMessage.findMany({
    where: { userId: agent.userId, agentRunId: { not: null } },
    orderBy: { sentAt: 'desc' },
    take: 50,
    select: { status: true },
  })
  if (recentEmails.length >= 20) {
    const bounced = recentEmails.filter((e) => e.status === 'bounced').length
    if (bounced / recentEmails.length > 0.03) {
      await pauseAgent(
        agent.id,
        agent.userId,
        'paused',
        `Bounce rate exceeded 3% (${bounced}/${recentEmails.length})`,
      )
      return false
    }
  }

  return true
}

function toMachineState(run: {
  id: string
  status: string
  currentStep: string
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
}): MachineRunState {
  return {
    ...run,
    status: run.status as RunStatus,
    currentStep: run.currentStep as RunStep,
  }
}

export async function applyTransition(
  runRow: Parameters<typeof toMachineState>[0] & { agentId: string; leadId: string },
  event: MachineEvent,
  context: { userId: string; leadEmail?: string | null },
) {
  const { next, effects } = transition(toMachineState(runRow), event)

  await prisma.agentRun.update({
    where: { id: runRow.id },
    data: {
      status: next.status,
      currentStep: next.currentStep,
      nextActionAt: next.nextActionAt,
      lockedUntil: null,
      attempts: next.attempts,
      followUpsSent: next.followUpsSent,
      rebuttalsSent: next.rebuttalsSent,
      lastMessageId: next.lastMessageId,
      bookingId: next.bookingId,
      dealId: next.dealId,
      emailSubject: next.emailSubject,
      emailBody: next.emailBody,
      replyBody: next.replyBody,
      replyClass: next.replyClass,
      meetingTime: next.meetingTime,
      meetingVerified: next.meetingVerified,
      completedAt: next.completedAt,
      error: next.error,
    },
  })

  for (const eff of effects) {
    const proceed = await executeEffect(runRow, eff, next, context)
    // A failed charge must stop later effects (e.g. never mark a deal won for an unpaid meeting).
    if (!proceed) break
  }

  return next
}

/**
 * Idempotently charges an outcome for a run and bumps the agent's counters exactly once
 * (only for the call that actually created the charge). On insufficient credits the agent
 * is paused as out_of_credits; the run itself stays active so it resumes after a top-up.
 */
export async function chargeRunOutcome(
  userId: string,
  run: { id: string; agentId: string },
  type: 'positive_reply' | 'meeting_verified',
): Promise<boolean> {
  const charge = await chargeOutcome(userId, run.id, type)
  if (!charge.ok) {
    await pauseAgent(run.agentId, userId, 'out_of_credits', `Insufficient credits for ${type}`)
    await prisma.agentEvent
      .create({ data: { agentRunId: run.id, type: 'charge_insufficient_credits', payload: { outcomeType: type } } })
      .catch(() => {})
    return false
  }
  if (!('duplicate' in charge)) {
    await prisma.bookedAgent.update({
      where: { id: run.agentId },
      data: {
        // PAYMENTS OFF
        // totalSpent: { increment: PRICE_CENTS[type] / 100 },
        ...(type === 'positive_reply' && { repliesReceived: { increment: 1 } }),
        ...(type === 'meeting_verified' && { meetingsBooked: { increment: 1 } }),
      },
    })
  }
  return true
}

async function releaseRunLock(runId: string) {
  await prisma.agentRun.update({ where: { id: runId }, data: { lockedUntil: null } }).catch(() => {})
}

/** Runs one effect. Returns false when later effects must be skipped (unpaid charge). */
async function executeEffect(
  runRow: { id: string; agentId: string; leadId: string; dealId: string | null },
  eff: MachineEffect,
  next: MachineRunState,
  context: { userId: string; leadEmail?: string | null },
): Promise<boolean> {
  switch (eff.type) {
    case 'LOG_EVENT': {
      await prisma.agentEvent.create({
        data: {
          agentRunId: runRow.id,
          type: eff.eventType,
          ...(eff.payload && { payload: eff.payload as Prisma.InputJsonValue }),
        },
      })
      break
    }

    case 'CHARGE_OUTCOME': {
      const paid = await chargeRunOutcome(context.userId, runRow, eff.outcomeType)
      if (!paid) {
        // Keep the run active at the step that needs payment; claimDueRuns skips it while
        // the agent is out_of_credits and picks it up again right after a top-up.
        await prisma.agentRun.update({
          where: { id: runRow.id },
          data: {
            status: 'active',
            currentStep: eff.outcomeType === 'positive_reply' ? 'booking' : 'meeting_proposed',
            nextActionAt: new Date(),
            meetingVerified: false,
            completedAt: null,
            error: 'Insufficient credits',
          },
        })
        return false
      }
      break
    }

    case 'CREATE_HUMAN_REVIEW_DRAFT': {
      await prisma.draftMessage.create({
        data: {
          userId: context.userId,
          channel: 'email',
          leadId: runRow.leadId,
          agentRunId: runRow.id,
          subject: eff.subject ?? next.emailSubject ?? 'Quick question',
          body: eff.body ?? next.emailBody ?? '',
          source: 'ai',
          createdByAi: true,
          priority: 9,
          aiPrompt: `Escalated from Booked validator: ${eff.reason}`,
        },
      })
      break
    }

    case 'CREATE_ESCALATION_TASK': {
      await prisma.task.create({
        data: {
          userId: context.userId,
          leadId: runRow.leadId,
          type: 'email',
          title: eff.title,
          notes: eff.notes,
        },
      })
      break
    }

    case 'SUPPRESS_EMAIL': {
      if (context.leadEmail) {
        await suppressAcrossUsers(context.leadEmail.trim().toLowerCase(), context.userId)
      }
      break
    }

    case 'ADVANCE_DEAL_HELD': {
      if (runRow.dealId) {
        const agent = await prisma.bookedAgent.findUnique({
          where: { id: runRow.agentId },
          select: { autoWinDeal: true },
        })
        const deal = await prisma.deal.findUnique({
          where: { id: runRow.dealId },
          include: { pipeline: { include: { stages: { orderBy: { position: 'asc' } } } } },
        })
        if (deal) {
          const targetStage = agent?.autoWinDeal
            ? deal.pipeline.stages.find((s) => /won/i.test(s.name))
            : deal.pipeline.stages.find((s) => /meeting\s*held/i.test(s.name)) ??
              deal.pipeline.stages.find((s) => /meeting/i.test(s.name))
          if (targetStage) {
            await prisma.deal.update({
              where: { id: deal.id },
              data: {
                stageId: targetStage.id,
                ...(agent?.autoWinDeal && { closedAt: new Date(), probability: 100 }),
              },
            })
          }
        }
      }
      break
    }
  }
  return true
}

// Free enrichment takes ~3.5 s per lead (website + search lookups); run a few in parallel.
const ENRICH_CONCURRENCY = 5

export async function topUpAgentLeads(
  agentId: string,
  deadlineMs: number,
  opts: { manual?: boolean } = {},
) {
  if (!isBookedEnabled() || Date.now() >= deadlineMs) return { researched: 0, skipped: 0 }

  const agent = await prisma.bookedAgent.findUnique({
    where: { id: agentId },
    include: { user: { select: { creditBalanceCents: true, bookedEnabled: true } } },
  })
  if (!agent || !(await checkAgentGates(agent, opts))) return { researched: 0, skipped: 0 }

  // PAYMENTS OFF: no credits needed to research leads
  // if (agent.user.creditBalanceCents < PRICE_CENTS.lead_researched) {
  //   await pauseAgent(agent.id, agent.userId, 'out_of_credits', 'Insufficient credits to research leads')
  //   return { researched: 0, skipped: 0 }
  // }

  const todayStart = startOfTodayInTz(agent.timezone)
  const createdToday = await prisma.agentRun.count({
    where: { agentId: agent.id, createdAt: { gte: todayStart } },
  })
  const remainingQuota = Math.max(0, agent.dailyNewLeads - createdToday)
  if (remainingQuota === 0) return { researched: 0, skipped: 0 }

  const listName = 'Booked Agent Prospects'
  let leadList = await prisma.leadList.findFirst({
    where: { userId: agent.userId, name: listName },
  })
  if (!leadList) {
    leadList = await prisma.leadList.create({
      data: { userId: agent.userId, name: listName },
    })
  }

  const existingRuns = await prisma.agentRun.findMany({
    where: { agentId: agent.id },
    select: { leadId: true, lead: { select: { linkedinUrl: true, email: true } } },
  })

  const seenUrls = new Set(
    existingRuns.map((r) => r.lead.linkedinUrl).filter(Boolean).map((u) => normalizeProfileUrl(u!)),
  )
  const excludedEmails = new Set(
    existingRuns.map((r) => r.lead.email?.toLowerCase()).filter(Boolean) as string[],
  )

  // Suppression / already-contacted checks run per qualified candidate (few per tick)
  // instead of loading the global unsubscribe table and every sent email each tick.
  const isAlreadyContactedOrSuppressed = async (email: string) => {
    const [suppressed, contacted] = await Promise.all([
      prisma.unsubscribe.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      }),
      prisma.emailMessage.findFirst({
        where: { userId: agent.userId, to: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      }),
    ])
    return Boolean(suppressed || contacted)
  }

  const icp = {
    targetRole: agent.targetRole,
    targetRegion: agent.targetRegion,
    targetKeywords: agent.targetKeywords,
  }
  // Rotate through up to 30 query shards, starting at a different one each tick:
  // re-running the same 4 queries returned the same people, so the pool dried up
  // after the first tick.
  const allShards = buildQueryShards(agent.targetRole, agent.targetRegion, 30)
  const offset = existingRuns.length % allShards.length
  const shards = [...allShards.slice(offset), ...allShards.slice(0, offset)]
  let researched = 0
  let skipped = 0

  type Candidate = {
    canonicalUrl: string | null
    fullName: string
    firstName: string
    lastName: string | null
    company: string | null
    finalHeadline: string | null
    about: string | null
    snippet: string | null
    score: number
    enrichment: Awaited<ReturnType<typeof enrichLeadFree>> | null
  }

  for (const shard of shards) {
    if (researched >= remainingQuota || Date.now() >= deadlineMs - 4000) break
    const searchQuery = [agent.targetRole, agent.targetRegion, ...agent.targetKeywords, shard]
      .filter(Boolean)
      .join(' ')

    // Capped so one slow search can't push the request past Vercel's 60 s limit.
    const exaResults = await withTimeout(searchExaForLeads(searchQuery, 20), STEP_TIMEOUT_MS, []).catch(() => [])

    // Cheap filters first (dedupe + ICP score), no network.
    const candidates: Candidate[] = []
    for (const r of exaResults) {
      const canonicalUrl = r.url ? normalizeProfileUrl(r.url) : null
      if (canonicalUrl && seenUrls.has(canonicalUrl)) {
        skipped++
        continue
      }
      if (canonicalUrl) seenUrls.add(canonicalUrl)

      const titleParts = r.title.split(/\s*[-–|•]\s*/)
      const rawHeadline = titleParts.slice(1).join(' - ') || ''
      const snippet = cleanProspectText(r.snippet)
      const profile = extractProfileFromSnippet(snippet ?? '')
      const finalHeadline = cleanProspectText(profile.headline || rawHeadline, 500)
      const finalLocation = cleanProspectText(profile.location, 200)
      const about = cleanProspectText(profile.about, 5000)

      const scoring = scoreLeadAgainstICP(
        { headline: finalHeadline, about, location: finalLocation, snippet },
        icp,
      )
      if (scoring.totalScore < agent.minScore) {
        skipped++
        continue
      }

      const fullName = cleanProspectText(titleParts[0]) || 'Unknown'
      const nameParts = fullName.split(/\s+/).filter(Boolean)
      candidates.push({
        canonicalUrl,
        fullName,
        firstName: cleanProspectText(nameParts[0], 100) || 'Unknown',
        lastName: cleanProspectText(nameParts.slice(1).join(' '), 150),
        company: cleanProspectText(profile.company, 200),
        finalHeadline,
        about,
        snippet,
        score: scoring.totalScore,
        enrichment: null,
      })
    }

    // Enrichment (~3.5 s each) runs ENRICH_CONCURRENCY at a time; charging stays sequential.
    for (let i = 0; i < candidates.length; i += ENRICH_CONCURRENCY) {
      if (researched >= remainingQuota || Date.now() >= deadlineMs - 4000) break
      const batch = candidates.slice(i, i + ENRICH_CONCURRENCY)
      await Promise.all(
        batch.map(async (c) => {
          // Enrich BEFORE creating an AgentRun or billing $0.05 (Decision #4: never bill for predicted emails)
          c.enrichment = await withTimeout(
            enrichLeadFree({
              fullName: c.fullName,
              company: c.company,
              headline: c.finalHeadline,
              linkedinAbout: c.about,
              linkedinSnippet: c.snippet,
            }),
            STEP_TIMEOUT_MS,
            null,
          ).catch(() => null)
        }),
      )

      for (const c of batch) {
        if (researched >= remainingQuota) break
        const enrichment = c.enrichment
        if (!enrichment?.email || enrichment.isPredicted) {
          skipped++
          continue
        }
        const normEmail = enrichment.email.trim().toLowerCase()
        if (excludedEmails.has(normEmail)) {
          skipped++
          continue
        }
        excludedEmails.add(normEmail)
        if (await isAlreadyContactedOrSuppressed(normEmail)) {
          skipped++
          continue
        }

        let lead = c.canonicalUrl
          ? await prisma.lead.findFirst({ where: { leadListId: leadList.id, linkedinUrl: c.canonicalUrl } })
          : null
        if (!lead) {
          lead = await prisma.lead.create({
            data: {
              leadListId: leadList.id,
              firstName: c.firstName,
              lastName: c.lastName,
              email: normEmail,
              phone: enrichment.phone,
              company: c.company,
              headline: c.finalHeadline,
              linkedinUrl: c.canonicalUrl,
              linkedinHeadline: c.finalHeadline,
              linkedinAbout: c.about,
              linkedinSnippet: cleanProspectText(c.snippet, 500),
              score: c.score,
              status: 'pending',
              enrichedAt: new Date(),
              enrichmentSource: enrichment.source ? `free-${enrichment.source}` : 'agent-reach-exa',
              customFields: {
                _enrichment: {
                  emails: enrichment.allEmailsFound,
                  phones: enrichment.allPhonesFound,
                  websiteUrl: enrichment.websiteUrl,
                  emailType: enrichment.emailType,
                  isPredicted: false,
                  source: enrichment.source,
                  confidence: enrichment.confidence,
                  enrichedAt: new Date().toISOString(),
                },
              } as Prisma.InputJsonValue,
            },
          })
        }

        const run = await prisma.agentRun.create({
          data: {
            agentId: agent.id,
            leadId: lead.id,
            status: 'active',
            currentStep: 'draft',
            nextActionAt: new Date(),
          },
        })

        const charge = await chargeOutcome(agent.userId, run.id, 'lead_researched')
        if (!charge.ok) {
          await prisma.agentRun.delete({ where: { id: run.id } }).catch(() => {})
          await pauseAgent(agent.id, agent.userId, 'out_of_credits', 'Insufficient credits during research')
          return { researched, skipped }
        }

        await prisma.bookedAgent.update({
          where: { id: agent.id },
          data: {
            leadsResearched: { increment: 1 },
            // PAYMENTS OFF
            // totalSpent: { increment: PRICE_CENTS.lead_researched / 100 },
          },
        })
        await prisma.agentEvent.create({
          data: {
            agentRunId: run.id,
            type: 'charged_lead_researched',
            payload: { score: c.score, email: normEmail, source: enrichment.source },
          },
        })
        researched++
      }
    }
  }

  return { researched, skipped }
}

async function pickAgentSender(agent: { userId: string; emailAccountId: string | null; timezone: string }) {
  let account = agent.emailAccountId
    ? await prisma.emailAccount.findFirst({ where: { id: agent.emailAccountId, userId: agent.userId } })
    : null
  if (!account) {
    account = await prisma.emailAccount.findFirst({
      where: { userId: agent.userId },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    })
  }

  if (!account) return { account: null, reason: 'No email sending account connected' }
  if (
    account.provider !== 'ses' &&
    account.provider !== 'sendgrid' &&
    account.provider !== 'resend' &&
    (!account.smtpHost || !account.smtpUser)
  ) {
    return { account: null, reason: 'Sender SMTP/provider credentials incomplete' }
  }

  const todayStart = startOfTodayInTz(agent.timezone)
  let dailySendCount = account.dailySendCount
  if (!account.dailySendResetAt || account.dailySendResetAt < todayStart) {
    await prisma.emailAccount.update({
      where: { id: account.id },
      data: { dailySendCount: 0, dailySendResetAt: new Date() },
    })
    dailySendCount = 0
  }

  const safeCeiling = Math.min(account.dailyLimit, 50)
  if (dailySendCount >= safeCeiling) {
    return { account: null, reason: 'Daily send limit reached for mailbox', rateLimited: true }
  }

  return { account }
}

export async function sendAgentEmailForRun(opts: {
  runId: string
  userId: string
  emailAccountId: string | null
  timezone: string
  companyAddress: string | null
  to: string
  leadId: string
  subject: string
  body: string
  inReplyTo?: string | null
  ignoreSendWindow?: boolean
}) {
  // Global unsubscribe / bounce suppression check (cross-user safe)
  const suppressed = await prisma.unsubscribe.findFirst({
    where: { email: opts.to.trim().toLowerCase() },
    select: { id: true },
  })
  if (suppressed) {
    return { skippedReason: 'suppressed' as const }
  }

  if (!opts.ignoreSendWindow && !isWithinSendWindow(opts.timezone, 9, 18)) {
    return { deferUntil: new Date(Date.now() + 60 * 60 * 1000) }
  }

  const senderPick = await pickAgentSender({
    userId: opts.userId,
    emailAccountId: opts.emailAccountId,
    timezone: opts.timezone,
  })
  if (!senderPick.account) {
    if (senderPick.rateLimited) {
      return { deferUntil: new Date(Date.now() + 60 * 60 * 1000) }
    }
    throw new Error(senderPick.reason || 'No email sender configured')
  }

  const account = senderPick.account
  const messageId = buildAgentMessageId(opts.runId, account.email)
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://outreachai.in'
  const unsubToken = createUnsubscribeToken({
    userId: opts.userId,
    email: opts.to,
    agentRunId: opts.runId,
  })
  const listUnsubscribeUrl = `${appUrl}/api/booked/unsubscribe?t=${encodeURIComponent(unsubToken)}`

  const signature = account.signature ? `\n\n${account.signature}` : ''
  const addressLine = opts.companyAddress ? `\n${opts.companyAddress}` : ''
  const footer = `\n\n---\n${addressLine ? `${addressLine.trim()}\n` : ''}Unsubscribe: ${listUnsubscribeUrl}`
  const text = `${opts.body}${signature}${footer}`
  const html = `<p>${opts.body.replace(/\n/g, '<br/>')}</p>${
    account.signature ? `<p>${account.signature.replace(/\n/g, '<br/>')}</p>` : ''
  }<hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0"/><p style="font-size:12px;color:#6b7280;">${
    opts.companyAddress ? `${opts.companyAddress}<br/>` : ''
  }<a href="${listUnsubscribeUrl}">Unsubscribe</a></p>`

  const msg = await prisma.emailMessage.create({
    data: {
      userId: opts.userId,
      emailAccountId: account.id,
      to: opts.to,
      subject: opts.subject,
      body: opts.body,
      status: 'sent',
      messageId,
      ...(opts.inReplyTo && { inReplyTo: opts.inReplyTo }),
      agentRunId: opts.runId,
    },
  })

  try {
    await sendViaAccount(account, {
      to: opts.to,
      subject: opts.subject,
      text,
      html,
      messageId,
      listUnsubscribeUrl,
      ...(opts.inReplyTo && {
        inReplyTo: opts.inReplyTo,
        references: [opts.inReplyTo],
      }),
    })
  } catch (err) {
    await prisma.emailMessage.delete({ where: { id: msg.id } }).catch(() => {})
    // Name the mailbox: a user with several mailboxes otherwise can't tell that the
    // agent is still sending from an old one.
    if (err instanceof Error && !err.message.includes(account.email)) {
      err.message = `Sending from ${account.email} failed: ${err.message}`
    }
    throw err
  }

  await prisma.emailAccount.update({
    where: { id: account.id },
    data: { dailySendCount: { increment: 1 } },
  })

  Activity.emailSent({
    userId: opts.userId,
    leadId: opts.leadId,
    subject: opts.subject,
    messageId: msg.id,
  }).catch(() => {})

  return { sent: true as const, messageId, dbMessageId: msg.id }
}

export async function executeAgentRun(runId: string) {
  const run = await prisma.agentRun.findUnique({
    where: { id: runId },
    include: {
      agent: {
        include: {
          user: { select: { id: true, name: true, creditBalanceCents: true, bookedEnabled: true } },
        },
      },
      lead: true,
    },
  })

  if (!run) return
  const now = new Date()

  try {
    if (!isBookedEnabled()) {
      await prisma.agentRun.update({ where: { id: run.id }, data: { lockedUntil: null } })
      return
    }

    if (run.currentStep === 'draft') {
      const draftResult = await generateSafeColdDraft({
        userId: run.agent.userId,
        offerBrief: run.agent.offerBrief,
        senderName: run.agent.user.name || 'Outreach Team',
        lead: run.lead,
      })

      if (!draftResult.ok) {
        await applyTransition(
          run,
          {
            type: 'DRAFT_HUMAN_REVIEW',
            subject: draftResult.draft?.subject,
            body: draftResult.draft?.body,
            reason: draftResult.errors.join('; '),
          },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      const mode = run.agent.mode === 'autopilot' ? 'autopilot' : 'approve'
      const nextState = await applyTransition(
        run,
        {
          type: 'DRAFT_CREATED',
          subject: draftResult.draft.subject,
          body: draftResult.draft.body,
          mode,
          now,
        },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )

      if (mode === 'approve') {
        await prisma.draftMessage.create({
          data: {
            userId: run.agent.userId,
            channel: 'email',
            leadId: run.leadId,
            agentRunId: run.id,
            subject: draftResult.draft.subject,
            body: draftResult.draft.body,
            source: 'ai',
            createdByAi: true,
            priority: 8,
            aiPrompt: 'Generated by Booked Agent',
          },
        })
        return
      }

      // In autopilot mode, fall through directly to send in the same tick!
      run.currentStep = nextState.currentStep
      run.emailSubject = nextState.emailSubject
      run.emailBody = nextState.emailBody
    }

    if (run.currentStep === 'send') {
      if (!run.lead.email) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'Lead has no deliverable email', now },
          { userId: run.agent.userId },
        )
        return
      }

      const sendOut = await sendAgentEmailForRun({
        runId: run.id,
        userId: run.agent.userId,
        emailAccountId: run.agent.emailAccountId,
        timezone: run.agent.timezone,
        companyAddress: run.agent.companyAddress,
        to: run.lead.email,
        leadId: run.leadId,
        subject: run.emailSubject || `Quick question, ${run.lead.firstName}`,
        body: run.emailBody || '',
      })

      if ('skippedReason' in sendOut && sendOut.skippedReason) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: sendOut.skippedReason, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }
      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await applyTransition(
          run,
          { type: 'WAIT_WINDOW', retryAt: sendOut.deferUntil },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      await applyTransition(
        run,
        { type: 'EMAIL_SENT', messageId: sendOut.messageId, now },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )
      return
    }

    if (run.currentStep === 'waiting_reply') {
      if (run.followUpsSent >= 2 || !run.lead.email) {
        await applyTransition(run, { type: 'FOLLOW_UP_DUE', now }, { userId: run.agent.userId })
        return
      }

      const fuNum = run.followUpsSent + 1
      const origSubject = run.emailSubject || 'Quick question'
      const fuSubject = origSubject.startsWith('Re:') ? origSubject : `Re: ${origSubject}`
      const fuBody =
        fuNum === 1
          ? `Hi ${run.lead.firstName},\n\nJust floating this back up in case my earlier note got buried. Open to a brief 15-minute chat next week?`
          : `Hi ${run.lead.firstName},\n\nLast quick nudge from my side — should I close the loop here for now?`

      const sendOut = await sendAgentEmailForRun({
        runId: run.id,
        userId: run.agent.userId,
        emailAccountId: run.agent.emailAccountId,
        timezone: run.agent.timezone,
        companyAddress: run.agent.companyAddress,
        to: run.lead.email,
        leadId: run.leadId,
        subject: fuSubject,
        body: fuBody,
        inReplyTo: run.lastMessageId,
      })

      if ('skippedReason' in sendOut && sendOut.skippedReason) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: sendOut.skippedReason, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }
      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await applyTransition(
          run,
          { type: 'WAIT_WINDOW', retryAt: sendOut.deferUntil },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      await applyTransition(
        run,
        { type: 'FOLLOW_UP_DUE', messageId: sendOut.messageId, now },
        { userId: run.agent.userId },
      )
      return
    }

    if (run.currentStep === 'classifying') {
      const cls = await classifyReplyV2({
        userId: run.agent.userId,
        replyText: run.replyBody || '',
        subject: run.emailSubject,
        originalBody: run.emailBody,
      })

      const nextState = await applyTransition(
        run,
        {
          type: 'REPLY_CLASSIFIED',
          label: cls.label,
          confidence: cls.confidence,
          now,
        },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )

      const fresh = await prisma.agentRun.findUnique({
        where: { id: run.id },
        select: { status: true, currentStep: true },
      })
      if (!fresh || fresh.status !== 'active') return

      run.currentStep = nextState.currentStep
      run.rebuttalsSent = nextState.rebuttalsSent
      run.replyClass = nextState.replyClass
    }

    if (run.currentStep === 'handling_objection') {
      if (!run.lead.email) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'Lead has no email for rebuttal', now },
          { userId: run.agent.userId },
        )
        return
      }

      const reb = await generateObjectionRebuttal({
        userId: run.agent.userId,
        offerBrief: run.agent.offerBrief,
        senderName: run.agent.user.name || 'Outreach Team',
        leadFirstName: run.lead.firstName,
        company: run.lead.company,
        originalSubject: run.emailSubject || 'Quick question',
        replyBody: run.replyBody || '',
        rebuttalNumber: Math.max(1, run.rebuttalsSent),
      })

      if (!reb.ok) {
        await applyTransition(
          run,
          {
            type: 'DRAFT_HUMAN_REVIEW',
            subject: reb.draft?.subject,
            body: reb.draft?.body,
            reason: `Rebuttal validation failed: ${reb.errors.join('; ')}`,
          },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      const sendOut = await sendAgentEmailForRun({
        runId: run.id,
        userId: run.agent.userId,
        emailAccountId: run.agent.emailAccountId,
        timezone: run.agent.timezone,
        companyAddress: run.agent.companyAddress,
        to: run.lead.email,
        leadId: run.leadId,
        subject: reb.draft.subject,
        body: reb.draft.body,
        inReplyTo: run.lastMessageId,
      })

      if ('skippedReason' in sendOut && sendOut.skippedReason) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: sendOut.skippedReason, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }
      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await applyTransition(
          run,
          { type: 'WAIT_WINDOW', retryAt: sendOut.deferUntil },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      await applyTransition(
        run,
        { type: 'REBUTTAL_SENT', messageId: sendOut.messageId, now },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )
      return
    }

    if (run.currentStep === 'booking') {
      if (!run.lead.email) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'Lead has no email for booking link', now },
          { userId: run.agent.userId },
        )
        return
      }

      const page = run.agent.meetingPageId
        ? await prisma.meetingPage.findFirst({
            where: { id: run.agent.meetingPageId, userId: run.agent.userId, active: true },
            select: { slug: true },
          })
        : await prisma.meetingPage.findFirst({
            where: { userId: run.agent.userId, active: true },
            orderBy: { createdAt: 'asc' },
            select: { slug: true },
          })

      if (!page) {
        await prisma.task.create({
          data: {
            userId: run.agent.userId,
            leadId: run.leadId,
            type: 'email',
            title: 'Create a Meeting Page to send booking link',
            notes: `Prospect ${run.lead.firstName} replied with interest, but no active MeetingPage was found.`,
          },
        })
        await applyTransition(
          run,
          { type: 'PAUSE', reason: 'No active MeetingPage configured' },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      // Pay-before-deliver: the booking link is what a positive reply buys, so the
      // charge (idempotent per run) must succeed first. This also covers runs that
      // reach `booking` via a manual retry or a human-confirmed low-confidence reply.
      if (!(await chargeRunOutcome(run.agent.userId, run, 'positive_reply'))) {
        await releaseRunLock(run.id)
        return
      }

      const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://outreachai.in'
      const rTok = createBookingRunToken(run.id)
      const bookingUrl = `${appUrl}/meet/${page.slug}?r=${encodeURIComponent(rTok)}`
      const bookingEmail = buildBookingProposalEmail({
        leadFirstName: run.lead.firstName,
        senderName: run.agent.user.name || 'Outreach Team',
        originalSubject: run.emailSubject || 'Quick chat',
        bookingUrl,
      })

      const sendOut = await sendAgentEmailForRun({
        runId: run.id,
        userId: run.agent.userId,
        emailAccountId: run.agent.emailAccountId,
        timezone: run.agent.timezone,
        companyAddress: run.agent.companyAddress,
        to: run.lead.email,
        leadId: run.leadId,
        subject: bookingEmail.subject,
        body: bookingEmail.body,
        inReplyTo: run.lastMessageId,
      })

      if ('skippedReason' in sendOut && sendOut.skippedReason) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: sendOut.skippedReason, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }
      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await applyTransition(
          run,
          { type: 'WAIT_WINDOW', retryAt: sendOut.deferUntil },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      await applyTransition(
        run,
        { type: 'MEETING_LINK_SENT', messageId: sendOut.messageId, now },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )
      return
    }

    if (run.currentStep === 'meeting_proposed') {
      if (!run.bookingId) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'No booking confirmed within 4 working days', now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      const booking = await prisma.booking.findUnique({
        where: { id: run.bookingId },
        select: { id: true, status: true, endAt: true },
      })

      if (!booking || booking.status !== 'confirmed') {
        await applyTransition(
          run,
          { type: 'MEETING_CANCELED_OR_DISPUTED', reason: 'Booking canceled before verification', now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      const verifyAt = new Date(booking.endAt.getTime() + 48 * 60 * 60 * 1000)
      if (verifyAt.getTime() > now.getTime()) {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: { nextActionAt: verifyAt, lockedUntil: null },
        })
        return
      }

      // Charge first; if credits are short the run stays at meeting_proposed and is
      // verified (and the deal advanced) only once the charge succeeds after a top-up.
      if (!(await chargeRunOutcome(run.agent.userId, run, 'meeting_verified'))) {
        await releaseRunLock(run.id)
        return
      }

      await applyTransition(
        run,
        { type: 'MEETING_VERIFIED', now },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )
      return
    }

    // Steps that wait for an external event (draft approval, human review, terminal
    // states): release the lock and clear nextActionAt so they are not re-claimed
    // on every tick.
    await prisma.agentRun.update({
      where: { id: run.id },
      data: { lockedUntil: null, nextActionAt: null },
    })
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err)
    console.error(`[booked/runner] Run ${run.id} failed step ${run.currentStep}:`, errMsg)
    Sentry.captureException(err)
    await applyTransition(
      run,
      { type: 'STEP_TRANSIENT_ERROR', error: errMsg.slice(0, 500), now },
      { userId: run.agent.userId, leadEmail: run.lead.email },
    ).catch(async () => {
      await prisma.agentRun.update({ where: { id: run.id }, data: { lockedUntil: null } }).catch(() => {})
    })
  }
}

export async function tickAgent(
  agentId: string,
  deadlineMs = Date.now() + 45_000,
  opts: { manual?: boolean; researchOnly?: boolean } = {},
) {
  if (!isBookedEnabled()) {
    return { killed: true, researched: 0, runsProcessed: 0 }
  }

  await prisma.bookedAgent.update({
    where: { id: agentId },
    data: { lastTickAt: new Date() },
  })

  const { researched } = await topUpAgentLeads(agentId, deadlineMs - 10_000, opts)
  // Run Now only needs new leads here: it unlocks and contacts them itself right
  // after. Follow-ups and replies are left to the background tick, so this request
  // stays short and predictable.
  if (opts.researchOnly) return { killed: false, researched, runsProcessed: 0 }
  const claimedIds = await claimDueRuns(25, agentId, opts)

  let runsProcessed = 0
  for (const runId of claimedIds) {
    if (Date.now() >= deadlineMs) {
      await prisma.agentRun.update({ where: { id: runId }, data: { lockedUntil: null } }).catch(() => {})
      continue
    }
    await executeAgentRun(runId)
    runsProcessed++
  }

  return { killed: false, researched, runsProcessed }
}

export async function tickAllBookedAgents(deadlineMs = Date.now() + 50_000) {
  if (!isBookedEnabled()) {
    return { killed: true, agentsTicked: 0, researched: 0, runsProcessed: 0 }
  }

  const runningAgents = await prisma.bookedAgent.findMany({
    where: { status: 'running' },
    orderBy: { lastTickAt: 'asc' },
    select: { id: true },
  })

  let researched = 0
  let agentsTicked = 0

  for (const ag of runningAgents) {
    if (Date.now() >= deadlineMs - 5_000) break
    await prisma.bookedAgent.update({ where: { id: ag.id }, data: { lastTickAt: new Date() } })
    const res = await topUpAgentLeads(ag.id, Math.min(deadlineMs - 5_000, Date.now() + 15_000))
    researched += res.researched
    agentsTicked++
  }

  const claimedIds = await claimDueRuns(25)
  let runsProcessed = 0
  for (const runId of claimedIds) {
    if (Date.now() >= deadlineMs) {
      await prisma.agentRun.update({ where: { id: runId }, data: { lockedUntil: null } }).catch(() => {})
      continue
    }
    await executeAgentRun(runId)
    runsProcessed++
  }

  return { killed: false, agentsTicked, researched, runsProcessed }
}

const STALE_HEARTBEAT_MS = 20 * 60 * 1000

export async function checkStaleBookedHeartbeats(): Promise<number> {
  const cutoff = new Date(Date.now() - STALE_HEARTBEAT_MS)
  const staleAgents = await prisma.bookedAgent.findMany({
    where: {
      status: 'running',
      lastTickAt: { lt: cutoff },
    },
    select: { id: true, userId: true, name: true, lastTickAt: true },
  })

  if (staleAgents.length === 0) return 0

  const summary = staleAgents
    .map((a) => `${a.name}(${a.id}) lastTick=${a.lastTickAt?.toISOString()}`)
    .join(', ')
  console.warn(`[booked/heartbeat] ${staleAgents.length} stale running agent(s): ${summary}`)
  Sentry.captureMessage(`Booked Agent stale heartbeat (${staleAgents.length} agents): ${summary}`, 'warning')

  if (process.env.BOOKED_ALERT_WEBHOOK_URL) {
    await fetch(process.env.BOOKED_ALERT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: `[OutreachAI Booked] Stale heartbeat detected (>20m) for ${staleAgents.length} running agent(s): ${summary}`,
      }),
    }).catch(() => {})
  }

  return staleAgents.length
}
