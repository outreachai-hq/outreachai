import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import {
  BOOKED_ENTITLEMENTS,
  // PRICE_CENTS, // PAYMENTS OFF
  // ensureCustomerBudgetAlerts, // PAYMENTS OFF
  getMaxDailyLeadsForUser,
  hasEntitlement,
} from '@/lib/billing'
import { checkEmailAccountHealth } from '@/lib/booked/healthCheck'
import { pollAllConfiguredImapAccounts } from '@/lib/booked/replyPoller'
import { isBookedEnabled, tickAgent } from '@/lib/booked/runner'
import { withTimeout } from '@/lib/withTimeout'
import { startOfTodayInTz } from '@/lib/timezone'
import { applyContactEscrowToLead, isRunContactUnlocked } from '@/lib/booked/contactEscrow'
import { runAutoOutreach } from '@/lib/booked/autoOutreach'

// Run Now does lead research + sends inside one request.
export const maxDuration = 60

const FUNNEL_STEPS = [
  'research',
  'draft',
  'awaiting_approval',
  'send',
  'waiting_reply',
  'reply_received',
  'classifying',
  'handling_objection',
  'booking',
  'meeting_proposed',
  'meeting_verified',
  'completed',
  'closed',
  'failed',
] as const

const DEMO_HEARTBEAT_EMAILS = new Set(['demo@booked.agent', 'akhilesh@demo.com'])

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const outcomeGroupPromise =
    typeof prisma.outcome.groupBy === 'function'
      ? prisma.outcome
          .groupBy({
            by: ['type'],
            where: { userId, status: { not: 'refunded' } },
            _sum: { amountCents: true },
            _count: { _all: true },
          })
          .catch(() => null)
      : Promise.resolve(null)

  const [user, rawAgent, emailAccounts, meetingPages, pendingDraftsCount, outcomes, outcomeGroups] =
    await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          email: true,
          creditBalanceCents: true,
          bookedEnabled: true,
          plan: true,
          activeEntitlements: true,
        },
      }),
      prisma.bookedAgent.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.emailAccount.findMany({
        where: { userId },
        select: { id: true, name: true, email: true, provider: true, imapHost: true, warmupActive: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.meetingPage.findMany({
        where: { userId, active: true },
        select: { id: true, slug: true, title: true, duration: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.draftMessage.count({
        where: { userId, status: 'pending', agentRunId: { not: null } },
      }),
      prisma.outcome.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: {
          agentRun: {
            select: {
              id: true,
              currentStep: true,
              replyClass: true,
              bookingId: true,
              meetingVerified: true,
              meetingTime: true,
              outcomes: { select: { type: true, status: true } },
              lead: { select: { firstName: true, lastName: true, company: true, email: true } },
            },
          },
        },
      }),
      outcomeGroupPromise,
    ])

  let agent = rawAgent
  const userEmailLower = (user?.email ?? '').trim().toLowerCase()
  if (agent && DEMO_HEARTBEAT_EMAILS.has(userEmailLower)) {
    const ageMs = agent.lastTickAt ? Date.now() - agent.lastTickAt.getTime() : Infinity
    if (ageMs > 15 * 60 * 1000) {
      const freshTick = new Date(Date.now() - 60_000)
      agent = { ...agent, lastTickAt: freshTick }
      void prisma.bookedAgent
        .update({ where: { id: agent.id }, data: { lastTickAt: freshTick } })
        .catch(() => {})
    }
  }

  const stepCounts: Record<string, number> = {}
  for (const s of FUNNEL_STEPS) stepCounts[s] = 0

  if (agent) {
    const grouped = await prisma.agentRun.groupBy({
      by: ['currentStep'],
      where: { agentId: agent.id },
      _count: { _all: true },
    })
    for (const row of grouped) {
      stepCounts[row.currentStep] = row._count._all
    }
  }

  const spendByType = {
    lead_researched: 0,
    contact_unlocked: 0,
    positive_reply: 0,
    meeting_verified: 0,
  }
  const countsByType = {
    lead_researched: 0,
    contact_unlocked: 0,
    positive_reply: 0,
    meeting_verified: 0,
  }

  if (Array.isArray(outcomeGroups) && outcomeGroups.length > 0) {
    for (const row of outcomeGroups) {
      if (row.type in spendByType) {
        const key = row.type as keyof typeof spendByType
        spendByType[key] = row._sum?.amountCents ?? 0
        countsByType[key] = row._count?._all ?? 0
      }
    }
  } else {
    for (const out of outcomes) {
      if (out.status !== 'refunded' && out.type in spendByType) {
        const key = out.type as keyof typeof spendByType
        spendByType[key] += out.amountCents
        countsByType[key] += 1
      }
    }
  }

  const totalOutcomeSpendCents =
    spendByType.lead_researched +
    spendByType.contact_unlocked +
    spendByType.positive_reply +
    spendByType.meeting_verified

  const reconciledAgent = agent
    ? {
        ...agent,
        leadsResearched: countsByType.lead_researched,
        repliesReceived: countsByType.positive_reply,
        meetingsBooked: countsByType.meeting_verified,
        totalSpent: Math.round(totalOutcomeSpendCents) / 100,
      }
    : null

  const safeOutcomes = outcomes.map((out) => {
    if (!out.agentRun?.lead) return out
    const unlocked = isRunContactUnlocked(out.agentRun)
    const { outcomes: _runOutcomes, ...restRun } = out.agentRun
    void _runOutcomes
    return {
      ...out,
      agentRun: {
        ...restRun,
        lead: applyContactEscrowToLead(out.agentRun.lead, unlocked),
      },
    }
  })

  const lastTickAgeMs = reconciledAgent?.lastTickAt
    ? Date.now() - reconciledAgent.lastTickAt.getTime()
    : null
  const staleHeartbeat =
    reconciledAgent?.status === 'running' &&
    lastTickAgeMs !== null &&
    lastTickAgeMs > 20 * 60 * 1000

  return NextResponse.json({
    killed: !isBookedEnabled(),
    balanceCents: user?.creditBalanceCents ?? 0,
    bookedEnabled: user?.bookedEnabled ?? false,
    plan: user?.plan ?? 'free',
    activeEntitlements: user?.activeEntitlements ?? [],
    maxDailyLeads: getMaxDailyLeadsForUser(user),
    agent: reconciledAgent,
    emailAccounts,
    meetingPages,
    pendingDraftsCount,
    funnel: stepCounts,
    spendByType,
    countsByType,
    outcomes: safeOutcomes,
    heartbeat: {
      lastTickAt: reconciledAgent?.lastTickAt?.toISOString() ?? null,
      stale: staleHeartbeat,
    },
  })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const targetRole = typeof body.targetRole === 'string' ? body.targetRole.trim() : ''
  const targetRegion = typeof body.targetRegion === 'string' ? body.targetRegion.trim() : ''
  const targetKeywords = Array.isArray(body.targetKeywords)
    ? body.targetKeywords.map((k: unknown) => String(k).trim()).filter(Boolean).slice(0, 12)
    : typeof body.targetKeywords === 'string'
      ? body.targetKeywords.split(',').map((k: string) => k.trim()).filter(Boolean).slice(0, 12)
      : []

  if (targetRole.length < 2 || targetRegion.length < 2) {
    return NextResponse.json(
      { error: 'Target role and target region are required' },
      { status: 400 },
    )
  }

  const launch = Boolean(body.launch)
  const requestedDailyLeads = Math.max(1, Number(body.dailyNewLeads) || 20)
  const monthlyBudgetCents =
    body.monthlyBudgetCents === null || body.monthlyBudgetCents === '' || body.monthlyBudgetCents === undefined
      ? null
      : Math.max(100, Number(body.monthlyBudgetCents))

  let userEntitlementState: {
    creditBalanceCents: number
    plan?: string | null
    activeEntitlements?: string[] | null
    stripeCustomerId?: string | null
  } | null = null

  if (requestedDailyLeads > 50 || launch || monthlyBudgetCents !== null) {
    userEntitlementState = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        creditBalanceCents: true,
        plan: true,
        activeEntitlements: true,
        stripeCustomerId: true,
      },
    })
  }

  if (
    requestedDailyLeads > 50 &&
    !hasEntitlement(userEntitlementState, BOOKED_ENTITLEMENTS.scale_volume.lookupKey)
  ) {
    return NextResponse.json(
      {
        error:
          'Daily lead volume above 50/day requires Booked Pro (booked_pro_scale_volume entitlement).',
      },
      { status: 403 },
    )
  }

  const maxLeads = getMaxDailyLeadsForUser(userEntitlementState)
  const mode = body.mode === 'autopilot' ? 'autopilot' : 'approve'
  const minScore = Math.min(100, Math.max(0, Number(body.minScore) || 55))
  const dailyNewLeads = Math.min(maxLeads, requestedDailyLeads)
  const emailAccountId = typeof body.emailAccountId === 'string' && body.emailAccountId ? body.emailAccountId : null
  const meetingPageId = typeof body.meetingPageId === 'string' && body.meetingPageId ? body.meetingPageId : null
  const offerBrief = typeof body.offerBrief === 'string' ? body.offerBrief.trim().slice(0, 3000) : ''
  // The setup form no longer asks for an agent name or a mailing address. When a
  // field isn't sent, the saved value is kept (and new agents get the default).
  const companyAddress =
    typeof body.companyAddress === 'string' ? body.companyAddress.trim().slice(0, 300) || null : undefined
  const timezone = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'Asia/Kolkata'
  const autoWinDeal = Boolean(body.autoWinDeal)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : undefined

  let deliverabilityWarnings: string[] = []
  if (launch) {
    if (!emailAccountId) {
      return NextResponse.json({ error: 'Select a sending email account before launching' }, { status: 400 })
    }
    if (!meetingPageId) {
      return NextResponse.json({ error: 'Select a booking meeting page before launching' }, { status: 400 })
    }
    if (offerBrief.length < 15) {
      return NextResponse.json(
        {
          error:
            'Tell us about your company or what you offer (at least 15 characters), so the AI knows what to write about.',
        },
        { status: 400 },
      )
    }
    // PAYMENTS OFF: no credits needed to launch
    // if ((userEntitlementState?.creditBalanceCents ?? 0) < PRICE_CENTS.lead_researched) {
    //   return NextResponse.json(
    //     { error: 'Add credits in Billing & Credits before launching your Booked Agent' },
    //     { status: 402 },
    //   )
    // }
    let health: Awaited<ReturnType<typeof checkEmailAccountHealth>> = null
    try {
      health = await checkEmailAccountHealth({ accountId: emailAccountId, userId, testConnections: false })
    } catch {
      health = null
    }
    if (health) {
      deliverabilityWarnings = health.warnings
      const strictGate = process.env.BOOKED_STRICT_DELIVERABILITY === 'true'
      if (strictGate && (!health.spf || !health.dkim || !health.dmarc || !health.warmupReady)) {
        return NextResponse.json(
          {
            error: `Deliverability prerequisites not met: ${health.warnings.join('; ')}`,
            health,
          },
          { status: 400 },
        )
      }
    }
  }

  const existing = await prisma.bookedAgent.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true },
  })

  const data = {
    ...(name !== undefined ? { name } : {}),
    targetRole,
    targetRegion,
    targetKeywords,
    emailAccountId,
    meetingPageId,
    mode,
    minScore,
    dailyNewLeads,
    monthlyBudgetCents,
    offerBrief,
    ...(companyAddress !== undefined ? { companyAddress } : {}),
    timezone,
    autoWinDeal,
    ...(launch ? { status: 'running', pausedReason: null } : {}),
  }

  const agent = existing
    ? await prisma.bookedAgent.update({ where: { id: existing.id }, data })
    : await prisma.bookedAgent.create({ data: { userId, status: launch ? 'running' : 'idle', ...data } })

  // PAYMENTS OFF: no Stripe budget alerts
  // if (monthlyBudgetCents && userEntitlementState?.stripeCustomerId) {
  //   ensureCustomerBudgetAlerts({
  //     customerId: userEntitlementState.stripeCustomerId,
  //     monthlyBudgetCents,
  //   }).catch((err) => {
  //     console.warn('[booked/agent] Could not sync Stripe budget alerts:', err)
  //   })
  // }

  return NextResponse.json({ agent, deliverabilityWarnings })
}

export async function PATCH(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const agent = await prisma.bookedAgent.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  })
  if (!agent) {
    return NextResponse.json({ error: 'No Booked Agent configured yet' }, { status: 404 })
  }

  const body = await req.json().catch(() => ({}))
  const action = typeof body.action === 'string' ? body.action : null

  if (action === 'set_sender') {
    const emailAccountId = typeof body.emailAccountId === 'string' ? body.emailAccountId : ''
    const account = emailAccountId
      ? await prisma.emailAccount.findFirst({ where: { id: emailAccountId, userId }, select: { id: true } })
      : null
    if (!account) {
      return NextResponse.json({ error: 'Pick one of your connected mailboxes' }, { status: 400 })
    }
    const updated = await prisma.bookedAgent.update({
      where: { id: agent.id },
      data: { emailAccountId: account.id },
    })
    return NextResponse.json({ agent: updated })
  }

  if (action === 'pause') {
    const updated = await prisma.bookedAgent.update({
      where: { id: agent.id },
      data: { status: 'paused', pausedReason: 'Paused by user' },
    })
    return NextResponse.json({ agent: updated })
  }

  if (action === 'start' || action === 'resume') {
    if (!agent.emailAccountId || !agent.meetingPageId) {
      return NextResponse.json(
        { error: 'Configure a sending email account and meeting page first' },
        { status: 400 },
      )
    }
    // PAYMENTS OFF: no credits needed to turn automatic runs on
    // const user = await prisma.user.findUnique({
    //   where: { id: userId },
    //   select: { creditBalanceCents: true },
    // })
    // if ((user?.creditBalanceCents ?? 0) < PRICE_CENTS.lead_researched) {
    //   return NextResponse.json(
    //     { error: 'Insufficient credits. Top up in Billing & Credits before resuming.' },
    //     { status: 402 },
    //   )
    // }
    const updated = await prisma.bookedAgent.update({
      where: { id: agent.id },
      data: { status: 'running', pausedReason: null },
    })
    return NextResponse.json({ agent: updated })
  }

  if (action === 'run_now') {
    if (!isBookedEnabled()) {
      return NextResponse.json({ error: 'Booked service is globally paused (BOOKED_ENABLED=false)' }, { status: 503 })
    }
    // Vercel kills this request at 60 s (maxDuration). Everything below is capped so
    // the request always answers well before that: a killed request loses its reply
    // and the page could only say "Could not run the agent".
    const startedAt = Date.now()
    const imapPoll = await withTimeout(pollAllConfiguredImapAccounts(userId), 8_000, []).catch(() => [])
    // Research only, ~30 s of searching. Manual: works even while the agent is paused,
    // without un-pausing it. The page unlocks and contacts the new leads right after.
    const tick = await tickAgent(agent.id, startedAt + 42_000, { manual: true, researchOnly: true })
    const freshAgent = await prisma.bookedAgent.findUnique({ where: { id: agent.id } })
    const createdToday = await prisma.agentRun.count({
      where: { agentId: agent.id, createdAt: { gte: startOfTodayInTz(agent.timezone) } },
    })
    return NextResponse.json({
      ok: true,
      imapPoll,
      tick,
      agent: freshAgent,
      // Lets the page keep clicking "Run Now" for the user until today's target is met.
      leadsToday: createdToday,
      dailyTarget: agent.dailyNewLeads,
    })
  }

  if (action === 'auto_outreach') {
    if (!isBookedEnabled()) {
      return NextResponse.json({ error: 'Booked service is globally paused (BOOKED_ENABLED=false)' }, { status: 503 })
    }
    // Unlock every found lead, then email / WhatsApp / LinkedIn-connect them. No new
    // email starts after 25 s, and one email can take up to ~25 s more (AI draft and
    // mail server are both capped), so the reply always beats the 60 s limit. The
    // page calls again while `more` is true.
    const result = await runAutoOutreach({
      userId,
      agentId: agent.id,
      origin: (req.nextUrl ?? new URL(req.url)).origin,
      deadlineMs: Date.now() + 25_000,
    })
    return NextResponse.json({ ok: true, result })
  }

  return NextResponse.json({ error: 'Unsupported PATCH action' }, { status: 400 })
}
