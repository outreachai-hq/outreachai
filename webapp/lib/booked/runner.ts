import type { Prisma } from '@prisma/client'
import * as Sentry from '@sentry/nextjs'
import { Resend } from 'resend'
import { prisma } from '../prisma'
import { PRICE_CENTS, chargeOutcome } from '../billing'
import { buildAgentMessageId, sendViaAccount } from '../email/transport'
import { enrichLeadFree } from '../freeEnrichment'
import { scoreLeadAgainstICP } from '../linkedinScoring'
import { extractProfileFromSnippet, searchExaForLeads } from '../mcporter'
import { buildQueryShards, cleanProspectText, normalizeProfileUrl } from '../prospectShards'
import { suppressAcrossUsers } from '../suppression'
import { isWithinSendWindow, startOfTodayInTz } from '../timezone'
import { Activity } from '../activity'
import { generateSafeColdDraft } from './drafter'
import {
  checkFastPathReply,
  classifyAgentReply,
  generateBookingReplyDraft,
  generateRebuttalDraft,
} from './classifier'
import { createBookingRunToken, createUnsubscribeToken } from './tokens'
import {
  type MachineEffect,
  type MachineEvent,
  type MachineRunState,
  type RunStatus,
  type RunStep,
  addWorkingDays,
  transition,
} from './machine'

export function isBookedEnabled(): boolean {
  return process.env.BOOKED_ENABLED !== 'false'
}

export async function claimDueRuns(limit = 25, agentId?: string): Promise<string[]> {
  if (!isBookedEnabled()) return []

  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)))
  const rows = agentId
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
      html: `<p>Hi ${user.name || 'there'},</p><p>Your Booked AI Sales Agent was paused because: <strong>${reason}</strong>.</p><p><a href="${appUrl}/settings#billing">Top up credits or check settings</a> to resume right where it left off.</p>`,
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

async function checkAgentGates(agent: {
  id: string
  userId: string
  status: string
  monthlyBudgetCents: number | null
  user: { creditBalanceCents: number; bookedEnabled: boolean }
}): Promise<boolean> {
  if (agent.status !== 'running') return false

  if (process.env.BOOKED_ALLOWLIST_ONLY === 'true' && !agent.user.bookedEnabled) {
    return false
  }

  // Monthly budget cap check
  if (agent.monthlyBudgetCents !== null) {
    const monthStart = new Date()
    monthStart.setUTCDate(1)
    monthStart.setUTCHours(0, 0, 0, 0)
    const agg = await prisma.outcome.aggregate({
      where: { userId: agent.userId, status: 'charged', createdAt: { gte: monthStart } },
      _sum: { amountCents: true },
    })
    const spentThisMonth = agg._sum.amountCents ?? 0
    if (spentThisMonth >= agent.monthlyBudgetCents) {
      await pauseAgent(agent.id, agent.userId, 'paused', 'Monthly budget cap reached')
      return false
    }
  }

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
    await executeEffect(runRow, eff, next, context)
  }

  return next
}

async function executeEffect(
  runRow: { id: string; agentId: string; leadId: string; dealId: string | null },
  eff: MachineEffect,
  next: MachineRunState,
  context: { userId: string; leadEmail?: string | null },
) {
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
      const charge = await chargeOutcome(context.userId, runRow.id, eff.outcomeType)
      if (!charge.ok) {
        await pauseAgent(
          runRow.agentId,
          context.userId,
          'out_of_credits',
          `Insufficient credits for ${eff.outcomeType}`,
        )
        await prisma.agentRun.update({
          where: { id: runRow.id },
          data: { status: 'paused', nextActionAt: null, error: 'Insufficient credits' },
        })
      } else if (!('duplicate' in charge)) {
        const deltaDollars = PRICE_CENTS[eff.outcomeType] / 100
        await prisma.bookedAgent.update({
          where: { id: runRow.agentId },
          data: {
            totalSpent: { increment: deltaDollars },
            ...(eff.outcomeType === 'positive_reply' && { repliesReceived: { increment: 1 } }),
            ...(eff.outcomeType === 'meeting_verified' && { meetingsBooked: { increment: 1 } }),
          },
        })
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
        await suppressAcrossUsers(context.leadEmail)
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
            ? deal.pipeline.stages.find((s) => s.type === 'won' || /won/i.test(s.name))
            : deal.pipeline.stages.find((s) => /meeting\s*held/i.test(s.name)) ??
              deal.pipeline.stages.find((s) => /meeting/i.test(s.name))
          if (targetStage) {
            await prisma.deal.update({
              where: { id: deal.id },
              data: {
                stageId: targetStage.id,
                ...(agent?.autoWinDeal && { status: 'won', wonAt: new Date(), probability: 100 }),
              },
            })
          }
        }
      }
      break
    }
  }
}

export async function topUpAgentLeads(agentId: string, deadlineMs: number) {
  if (!isBookedEnabled() || Date.now() >= deadlineMs) return { researched: 0, skipped: 0 }

  const agent = await prisma.bookedAgent.findUnique({
    where: { id: agentId },
    include: { user: { select: { creditBalanceCents: true, bookedEnabled: true } } },
  })
  if (!agent || !(await checkAgentGates(agent))) return { researched: 0, skipped: 0 }

  if (agent.user.creditBalanceCents < PRICE_CENTS.lead_researched) {
    await pauseAgent(agent.id, agent.userId, 'out_of_credits', 'Insufficient credits to research leads')
    return { researched: 0, skipped: 0 }
  }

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

  const [existingRuns, sentMessages, suppressedRows] = await Promise.all([
    prisma.agentRun.findMany({
      where: { agentId: agent.id },
      select: { leadId: true, lead: { select: { linkedinUrl: true, email: true } } },
    }),
    prisma.emailMessage.findMany({
      where: { userId: agent.userId },
      select: { to: true },
    }),
    prisma.unsubscribe.findMany({ select: { email: true } }),
  ])

  const seenUrls = new Set(
    existingRuns.map((r) => r.lead.linkedinUrl).filter(Boolean).map((u) => normalizeProfileUrl(u!)),
  )
  const excludedEmails = new Set([
    ...existingRuns.map((r) => r.lead.email?.toLowerCase()).filter(Boolean),
    ...sentMessages.map((m) => m.to.toLowerCase()),
    ...suppressedRows.map((s) => s.email.toLowerCase()),
  ] as string[])

  const icp = {
    targetRole: agent.targetRole,
    targetRegion: agent.targetRegion,
    targetKeywords: agent.targetKeywords,
  }
  const shards = buildQueryShards(agent.targetRole, agent.targetRegion, 4)
  let researched = 0
  let skipped = 0

  for (const shard of shards) {
    if (researched >= remainingQuota || Date.now() >= deadlineMs - 2000) break
    const searchQuery = [agent.targetRole, agent.targetRegion, ...agent.targetKeywords, shard]
      .filter(Boolean)
      .join(' ')

    const exaResults = await searchExaForLeads(searchQuery, Math.min(20, remainingQuota * 3))

    for (const r of exaResults) {
      if (researched >= remainingQuota || Date.now() >= deadlineMs - 1500) break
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
      const firstName = cleanProspectText(nameParts[0], 100) || 'Unknown'
      const lastName = cleanProspectText(nameParts.slice(1).join(' '), 150)

      // Enrich BEFORE creating an AgentRun or billing $0.05 (Decision #4: never bill for predicted emails)
      const enrichment = await enrichLeadFree({
        fullName,
        company: profile.company,
        headline: finalHeadline,
        linkedinAbout: about,
        linkedinSnippet: snippet,
      })

      if (!enrichment.email || enrichment.isPredicted) {
        skipped++
        continue
      }
      const normEmail = enrichment.email.trim().toLowerCase()
      if (excludedEmails.has(normEmail)) {
        skipped++
        continue
      }
      excludedEmails.add(normEmail)

      let lead = canonicalUrl
        ? await prisma.lead.findFirst({ where: { leadListId: leadList.id, linkedinUrl: canonicalUrl } })
        : null
      if (!lead) {
        lead = await prisma.lead.create({
          data: {
            leadListId: leadList.id,
            firstName,
            lastName,
            email: normEmail,
            phone: enrichment.phone,
            company: cleanProspectText(profile.company, 200),
            headline: finalHeadline,
            linkedinUrl: canonicalUrl,
            linkedinHeadline: finalHeadline,
            linkedinAbout: about,
            linkedinSnippet: cleanProspectText(snippet, 500),
            score: scoring.totalScore,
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
          totalSpent: { increment: PRICE_CENTS.lead_researched / 100 },
        },
      })
      await prisma.agentEvent.create({
        data: {
          agentRunId: run.id,
          type: 'charged_lead_researched',
          payload: { score: scoring.totalScore, email: normEmail, source: enrichment.source },
        },
      })
      researched++
    }
  }

  return { researched, skipped }
}

async function pickAgentSender(agent: { userId: string; emailAccountId: string | null; timezone: string }) {
  const account = agent.emailAccountId
    ? await prisma.emailAccount.findFirst({ where: { id: agent.emailAccountId, userId: agent.userId } })
    : await prisma.emailAccount.findFirst({ where: { userId: agent.userId, isDefault: true } })

  if (!account) return { account: null, reason: 'No email sending account connected' }
  if (
    account.provider !== 'ses' &&
    account.provider !== 'sendgrid' &&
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

  if (dailySendCount >= account.dailyLimit) {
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
}) {
  // Global unsubscribe / bounce suppression check (cross-user safe)
  const suppressed = await prisma.unsubscribe.findFirst({
    where: { email: opts.to.trim().toLowerCase() },
    select: { id: true },
  })
  if (suppressed) {
    return { skippedReason: 'suppressed' as const }
  }

  if (!isWithinSendWindow(opts.timezone, 9, 18)) {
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

async function resolveAgentBookingUrl(
  userId: string,
  meetingPageId: string | null,
  runId: string,
): Promise<string | null> {
  const page = meetingPageId
    ? await prisma.meetingPage.findFirst({ where: { id: meetingPageId, userId, active: true } })
    : await prisma.meetingPage.findFirst({ where: { userId, active: true } })
  if (!page) return null
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://outreachai.in'
  const token = createBookingRunToken(runId)
  return `${appUrl}/meet/${page.slug}?r=${encodeURIComponent(token)}`
}

async function ensureAgentBookingUrl(
  userId: string,
  meetingPageId: string | null,
  runId: string,
): Promise<string> {
  const existing = await resolveAgentBookingUrl(userId, meetingPageId, runId)
  if (existing) return existing

  // Auto-provision a default active MeetingPage if the user hasn't created one yet
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true },
  })
  const baseSlug = (user?.name || user?.email?.split('@')[0] || 'meet')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'meet'
  const slug = `${baseSlug}-${userId.slice(-6).toLowerCase()}`

  const page = await prisma.meetingPage.upsert({
    where: { userId },
    update: { active: true },
    create: {
      userId,
      slug,
      title: '15-Minute Intro Chat',
      duration: 15,
      timezone: 'Asia/Kolkata',
      weeklyHours: {
        mon: [[9, 17]],
        tue: [[9, 17]],
        wed: [[9, 17]],
        thu: [[9, 17]],
        fri: [[9, 17]],
      },
      bufferMins: 15,
      active: true,
    },
  })

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') || 'https://outreachai.in'
  const token = createBookingRunToken(runId)
  return `${appUrl}/meet/${page.slug}?r=${encodeURIComponent(token)}`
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
      if ('sent' in sendOut && sendOut.sent) {
        await applyTransition(
          run,
          { type: 'EMAIL_SENT', messageId: sendOut.messageId, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
      }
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
      if ('sent' in sendOut && sendOut.sent) {
        await applyTransition(
          run,
          { type: 'FOLLOW_UP_DUE', messageId: sendOut.messageId, now },
          { userId: run.agent.userId },
        )
      }
      return
    }

    // ── Phase 3: Classify inbound reply ──────────────────────────────────────
    if (run.currentStep === 'classifying') {
      const fast = checkFastPathReply({
        fromEmail: run.lead.email ?? '',
        subject: run.emailSubject ?? '',
        body: run.replyBody ?? '',
      })

      if (fast.fastPath && fast.kind === 'bounce') {
        if (run.lead.email) await suppressAcrossUsers(run.lead.email)
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: fast.reason, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      const classification =
        fast.fastPath && (fast.kind === 'out_of_office' || fast.kind === 'unsubscribe')
          ? { label: fast.label, confidence: fast.confidence, reason: fast.reason }
          : await classifyAgentReply({
              userId: run.agent.userId,
              replyText: run.replyBody ?? '',
              originalSubject: run.emailSubject,
              originalBody: run.emailBody,
            })

      if (fast.fastPath && fast.kind === 'unsubscribe' && run.lead.email) {
        await suppressAcrossUsers(run.lead.email)
      }

      await prisma.agentRun.update({
        where: { id: run.id },
        data: {
          replyConfidence: classification.confidence,
          replyReason: classification.reason,
        },
      })

      const nextState = await applyTransition(
        run,
        {
          type: 'REPLY_CLASSIFIED',
          label: classification.label,
          confidence: classification.confidence,
          now,
        },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      )

      // If still active and transitioned to handling_objection or booking, fall through in the same tick!
      if (nextState.status !== 'active') return
      run.currentStep = nextState.currentStep
      run.replyClass = nextState.replyClass
      run.rebuttalsSent = nextState.rebuttalsSent
    }

    // ── Phase 3: Handle objection / question (max 2 rebuttals) ───────────────
    if (run.currentStep === 'handling_objection') {
      if (!run.lead.email) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'Lead has no email for rebuttal', now },
          { userId: run.agent.userId },
        )
        return
      }

      const meetingUrl = await resolveAgentBookingUrl(run.agent.userId, run.agent.meetingPageId, run.id)
      const rebuttal = await generateRebuttalDraft({
        userId: run.agent.userId,
        offerBrief: run.agent.offerBrief,
        senderName: run.agent.user.name || 'Outreach Team',
        leadFirstName: run.lead.firstName,
        originalSubject: run.emailSubject || 'Quick question',
        originalBody: run.emailBody || '',
        prospectReply: run.replyBody || '',
        classification: run.replyClass === 'question' ? 'question' : 'objection',
        bookingUrl: meetingUrl,
      })

      if (!rebuttal.ok) {
        await applyTransition(
          run,
          { type: 'DRAFT_HUMAN_REVIEW', reason: rebuttal.reason },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
        return
      }

      if (run.agent.mode !== 'autopilot') {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: {
            currentStep: 'awaiting_approval',
            emailSubject: rebuttal.subject,
            emailBody: rebuttal.body,
            nextActionAt: null,
            lockedUntil: null,
          },
        })
        await prisma.draftMessage.create({
          data: {
            userId: run.agent.userId,
            channel: 'email',
            leadId: run.leadId,
            agentRunId: run.id,
            subject: rebuttal.subject,
            body: rebuttal.body,
            source: 'ai',
            createdByAi: true,
            priority: 9,
            aiPrompt: `Booked rebuttal (${run.replyClass ?? 'objection'})`,
          },
        })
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
        subject: rebuttal.subject,
        body: rebuttal.body,
        inReplyTo: run.lastMessageId,
      })

      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: { nextActionAt: sendOut.deferUntil, lockedUntil: null },
        })
        return
      }
      if ('sent' in sendOut && sendOut.sent) {
        await applyTransition(
          run,
          { type: 'REBUTTAL_SENT', messageId: sendOut.messageId, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
      }
      return
    }

    // ── Phase 3: Send signed booking link to interested prospect ─────────────
    if (run.currentStep === 'booking') {
      if (!run.lead.email) {
        await applyTransition(
          run,
          { type: 'RESEARCH_SKIPPED', reason: 'Lead has no email for booking link', now },
          { userId: run.agent.userId },
        )
        return
      }

      const bookingUrl = await ensureAgentBookingUrl(run.agent.userId, run.agent.meetingPageId, run.id)
      const draft = await generateBookingReplyDraft({
        userId: run.agent.userId,
        offerBrief: run.agent.offerBrief,
        senderName: run.agent.user.name || 'Outreach Team',
        leadFirstName: run.lead.firstName,
        originalSubject: run.emailSubject || 'Quick chat',
        prospectReply: run.replyBody || '',
        bookingUrl,
      })

      if (run.agent.mode !== 'autopilot') {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: {
            currentStep: 'awaiting_approval',
            emailSubject: draft.subject,
            emailBody: draft.body,
            nextActionAt: null,
            lockedUntil: null,
          },
        })
        await prisma.draftMessage.create({
          data: {
            userId: run.agent.userId,
            channel: 'email',
            leadId: run.leadId,
            agentRunId: run.id,
            subject: draft.subject,
            body: draft.body,
            source: 'ai',
            createdByAi: true,
            priority: 10,
            aiPrompt: 'Booked positive-reply meeting link draft',
          },
        })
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
        subject: draft.subject,
        body: draft.body,
        inReplyTo: run.lastMessageId,
      })

      if ('deferUntil' in sendOut && sendOut.deferUntil) {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: { nextActionAt: sendOut.deferUntil, lockedUntil: null },
        })
        return
      }
      if ('sent' in sendOut && sendOut.sent) {
        await applyTransition(
          run,
          { type: 'MEETING_LINK_SENT', messageId: sendOut.messageId, now },
          { userId: run.agent.userId, leadEmail: run.lead.email },
        )
      }
      return
    }

    // ── Phase 3: Verify held meeting after 48h dispute window (or nudge) ─────
    if (run.currentStep === 'meeting_proposed') {
      if (run.bookingId) {
        const booking = await prisma.booking.findUnique({
          where: { id: run.bookingId },
          select: { id: true, status: true, endAt: true, noShowAt: true },
        })
        if (!booking || booking.status === 'cancelled' || booking.noShowAt || run.noShowReportedAt) {
          await applyTransition(
            run,
            {
              type: 'MEETING_CANCELED_OR_DISPUTED',
              reason: booking?.status === 'cancelled' ? 'Booking cancelled' : 'Reported as no-show',
              now,
            },
            { userId: run.agent.userId },
          )
          return
        }

        const verifyEligibleAt = booking.endAt.getTime() + 48 * 60 * 60 * 1000
        if (now.getTime() >= verifyEligibleAt) {
          await applyTransition(
            run,
            { type: 'MEETING_VERIFIED', now },
            { userId: run.agent.userId, leadEmail: run.lead.email },
          )
          return
        }

        await prisma.agentRun.update({
          where: { id: run.id },
          data: { nextActionAt: new Date(verifyEligibleAt), lockedUntil: null },
        })
        return
      }

      // Meeting link was sent, but prospect has not booked yet
      if (run.followUpsSent < 2 && run.lead.email) {
        const bookingUrl = await ensureAgentBookingUrl(run.agent.userId, run.agent.meetingPageId, run.id)
        const nudgeSubject = (run.emailSubject || 'Quick chat').startsWith('Re:')
          ? (run.emailSubject || 'Re: Quick chat')
          : `Re: ${run.emailSubject || 'Quick chat'}`
        const nudgeBody = `Hi ${run.lead.firstName},\n\nJust following up with my calendar link in case it's still helpful — feel free to pick any slot here:\n${bookingUrl}`
        const sendOut = await sendAgentEmailForRun({
          runId: run.id,
          userId: run.agent.userId,
          emailAccountId: run.agent.emailAccountId,
          timezone: run.agent.timezone,
          companyAddress: run.agent.companyAddress,
          to: run.lead.email,
          leadId: run.leadId,
          subject: nudgeSubject,
          body: nudgeBody,
          inReplyTo: run.lastMessageId,
        })
        if ('sent' in sendOut && sendOut.sent) {
          await prisma.agentRun.update({
            where: { id: run.id },
            data: {
              followUpsSent: { increment: 1 },
              lastMessageId: sendOut.messageId,
              nextActionAt: addWorkingDays(now, 4),
              lockedUntil: null,
            },
          })
          await prisma.agentEvent.create({
            data: { agentRunId: run.id, type: 'booking_nudge_sent', payload: { messageId: sendOut.messageId } },
          })
          return
        }
      }

      // Exhausted nudges without booking -> close run cleanly
      await prisma.agentRun.update({
        where: { id: run.id },
        data: { status: 'completed', currentStep: 'closed', nextActionAt: null, completedAt: now, lockedUntil: null },
      })
      return
    }

    await prisma.agentRun.update({ where: { id: run.id }, data: { lockedUntil: null } })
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

export async function tickAgent(agentId: string, deadlineMs = Date.now() + 45_000) {
  if (!isBookedEnabled()) {
    return { killed: true, researched: 0, runsProcessed: 0 }
  }

  await prisma.bookedAgent.update({
    where: { id: agentId },
    data: { lastTickAt: new Date() },
  })

  const { researched } = await topUpAgentLeads(agentId, deadlineMs - 10_000)
  const claimedIds = await claimDueRuns(25, agentId)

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
