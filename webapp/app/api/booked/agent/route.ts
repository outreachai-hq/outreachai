import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { isStripeConfigured, PRICE_CENTS } from '@/lib/billing'
import { isBookedEnabled } from '@/lib/booked/runner'
import { checkDomainDnsHealth } from '@/lib/booked/health'
import { DEFAULT_MIN_SCORE } from '@/lib/linkedinScoring'

async function buildAgentDashboardPayload(userId: string) {
  const [user, agent, emailAccounts, meetingPage] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        creditBalanceCents: true,
        lowBalanceWarnedAt: true,
        bookedEnabled: true,
      },
    }),
    prisma.bookedAgent.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.emailAccount.findMany({
      where: { userId },
      select: {
        id: true,
        name: true,
        email: true,
        provider: true,
        imapHost: true,
        dailyLimit: true,
        dailySendCount: true,
        warmupActive: true,
        isDefault: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.meetingPage.findUnique({
      where: { userId },
      select: { id: true, slug: true, title: true, duration: true, active: true },
    }),
  ])

  let funnel = {
    researched: { count: 0, spendCents: 0 },
    sent: { count: 0, spendCents: 0 },
    replied: { count: 0, spendCents: 0 },
    positive: { count: 0, spendCents: 0 },
    booked: { count: 0, spendCents: 0 },
    held: { count: 0, spendCents: 0 },
    awaitingApproval: 0,
    needsReview: 0,
  }

  if (agent) {
    const [runs, outcomes] = await Promise.all([
      prisma.agentRun.findMany({
        where: { agentId: agent.id },
        select: {
          id: true,
          status: true,
          currentStep: true,
          lastMessageId: true,
          replyBody: true,
          replyClass: true,
          bookingId: true,
          meetingVerified: true,
        },
      }),
      prisma.outcome.findMany({
        where: { userId, status: 'charged', agentRun: { agentId: agent.id } },
        select: { type: true, amountCents: true },
      }),
    ])

    const spendByType = {
      lead_researched: 0,
      positive_reply: 0,
      meeting_verified: 0,
    }
    for (const o of outcomes) {
      if (o.type in spendByType) {
        spendByType[o.type as keyof typeof spendByType] += o.amountCents
      }
    }

    const researchedCount = runs.length
    const sentCount = runs.filter((r) => Boolean(r.lastMessageId)).length
    const repliedCount = runs.filter((r) => Boolean(r.replyBody)).length
    const positiveCount = runs.filter((r) => r.replyClass === 'interested').length
    const bookedCount = runs.filter((r) => Boolean(r.bookingId)).length
    const heldCount = runs.filter((r) => r.meetingVerified).length
    const awaitingApproval = runs.filter((r) => r.currentStep === 'awaiting_approval').length
    const needsReview = runs.filter(
      (r) => r.status === 'paused' && (r.replyClass === 'interested' || r.replyClass === 'other'),
    ).length

    funnel = {
      researched: { count: researchedCount, spendCents: spendByType.lead_researched },
      sent: { count: sentCount, spendCents: 0 },
      replied: { count: repliedCount, spendCents: 0 },
      positive: { count: positiveCount, spendCents: spendByType.positive_reply },
      booked: { count: bookedCount, spendCents: 0 },
      held: { count: heldCount, spendCents: spendByType.meeting_verified },
      awaitingApproval,
      needsReview,
    }
  }

  const lastTickAt = agent?.lastTickAt ?? null
  const minutesAgo = lastTickAt
    ? Math.max(0, Math.floor((Date.now() - lastTickAt.getTime()) / 60_000))
    : null

  return {
    agent,
    emailAccounts,
    meetingPage,
    billing: {
      creditBalanceCents: user?.creditBalanceCents ?? 0,
      lowBalanceWarnedAt: user?.lowBalanceWarnedAt ?? null,
      bookedEnabled: user?.bookedEnabled ?? false,
      allowlistRequired: process.env.BOOKED_ALLOWLIST_ONLY === 'true',
      stripeConfigured: isStripeConfigured(),
      pricesCents: PRICE_CENTS,
    },
    funnel,
    heartbeat: {
      lastTickAt: lastTickAt ? lastTickAt.toISOString() : null,
      minutesAgo,
      stale: agent?.status === 'running' && minutesAgo !== null && minutesAgo > 20,
      killed: !isBookedEnabled(),
    },
  }
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const payload = await buildAgentDashboardPayload(session.user.id)
  return NextResponse.json(payload)
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const targetRole = typeof body.targetRole === 'string' ? body.targetRole.trim() : ''
  const targetRegion = typeof body.targetRegion === 'string' ? body.targetRegion.trim() : ''
  const offerBrief = typeof body.offerBrief === 'string' ? body.offerBrief.trim() : ''

  if (!targetRole) {
    return NextResponse.json({ error: 'Target role is required' }, { status: 400 })
  }
  if (!offerBrief || offerBrief.length < 15) {
    return NextResponse.json(
      { error: 'Offer brief is required (min 15 characters) so AI never hallucinates claims.' },
      { status: 400 },
    )
  }

  const targetKeywords = Array.isArray(body.targetKeywords)
    ? body.targetKeywords
        .filter((k: unknown): k is string => typeof k === 'string')
        .map((k: string) => k.trim())
        .filter(Boolean)
    : typeof body.targetKeywords === 'string'
    ? body.targetKeywords
        .split(',')
        .map((k: string) => k.trim())
        .filter(Boolean)
    : []

  const mode = body.mode === 'autopilot' ? 'autopilot' : 'approve'
  const minScore = Math.min(95, Math.max(20, Math.round(Number(body.minScore ?? DEFAULT_MIN_SCORE))))
  const dailyNewLeads = Math.min(200, Math.max(1, Math.round(Number(body.dailyNewLeads ?? 20))))
  const monthlyBudgetCents =
    body.monthlyBudgetCents === null || body.monthlyBudgetCents === '' || body.monthlyBudgetCents === undefined
      ? null
      : Math.max(100, Math.round(Number(body.monthlyBudgetCents)))
  const emailAccountId = typeof body.emailAccountId === 'string' && body.emailAccountId ? body.emailAccountId : null
  const meetingPageId = typeof body.meetingPageId === 'string' && body.meetingPageId ? body.meetingPageId : null
  const timezone = typeof body.timezone === 'string' && body.timezone.trim() ? body.timezone.trim() : 'Asia/Kolkata'
  const companyAddress =
    typeof body.companyAddress === 'string' && body.companyAddress.trim()
      ? body.companyAddress.trim()
      : null
  const autoWinDeal = Boolean(body.autoWinDeal)
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Sales Agent'
  const desiredStatus = body.status === 'running' ? 'running' : 'idle'

  // Validate sending account ownership & DNS gate when starting immediately
  if (emailAccountId) {
    const acc = await prisma.emailAccount.findFirst({
      where: { id: emailAccountId, userId: session.user.id },
    })
    if (!acc) {
      return NextResponse.json({ error: 'Selected email account not found' }, { status: 404 })
    }
    if (desiredStatus === 'running' && process.env.NODE_ENV === 'production') {
      const domain = acc.email.split('@')[1]?.toLowerCase() ?? ''
      const dns = await checkDomainDnsHealth(domain)
      if (!dns.spf || !dns.dmarc) {
        return NextResponse.json(
          {
            error: `Deliverability gate blocked launch: ${domain} must pass both SPF and DMARC before starting autonomous sends.`,
          },
          { status: 422 },
        )
      }
    }
  } else if (desiredStatus === 'running') {
    return NextResponse.json(
      { error: 'Connect and select a sending email account before starting the agent.' },
      { status: 400 },
    )
  }

  const existing = await prisma.bookedAgent.findFirst({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
  })

  const data = {
    name,
    targetRole,
    targetRegion,
    targetKeywords,
    emailAccountId,
    meetingPageId,
    calendarLinked: Boolean(meetingPageId),
    offerBrief,
    mode,
    minScore,
    dailyNewLeads,
    monthlyBudgetCents,
    timezone,
    companyAddress,
    autoWinDeal,
    status: desiredStatus,
    ...(desiredStatus === 'running' ? { pausedReason: null } : {}),
  }

  if (existing) {
    await prisma.bookedAgent.update({ where: { id: existing.id }, data })
  } else {
    await prisma.bookedAgent.create({
      data: { userId: session.user.id, ...data },
    })
  }

  const payload = await buildAgentDashboardPayload(session.user.id)
  return NextResponse.json(payload, { status: existing ? 200 : 201 })
}

export async function PATCH(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const agent = await prisma.bookedAgent.findFirst({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
  })
  if (!agent) {
    return NextResponse.json({ error: 'Booked agent not configured yet' }, { status: 404 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const patch: Record<string, unknown> = {}

  if (typeof body.name === 'string' && body.name.trim()) patch.name = body.name.trim()
  if (typeof body.targetRole === 'string' && body.targetRole.trim()) patch.targetRole = body.targetRole.trim()
  if (typeof body.targetRegion === 'string') patch.targetRegion = body.targetRegion.trim()
  if (Array.isArray(body.targetKeywords)) {
    patch.targetKeywords = body.targetKeywords
      .filter((k: unknown): k is string => typeof k === 'string')
      .map((k: string) => k.trim())
      .filter(Boolean)
  }
  if (typeof body.offerBrief === 'string' && body.offerBrief.trim().length >= 15) {
    patch.offerBrief = body.offerBrief.trim()
  }
  if (body.mode === 'approve' || body.mode === 'autopilot') patch.mode = body.mode
  if (typeof body.minScore === 'number') {
    patch.minScore = Math.min(95, Math.max(20, Math.round(body.minScore)))
  }
  if (typeof body.dailyNewLeads === 'number') {
    patch.dailyNewLeads = Math.min(200, Math.max(1, Math.round(body.dailyNewLeads)))
  }
  if ('monthlyBudgetCents' in body) {
    patch.monthlyBudgetCents =
      body.monthlyBudgetCents === null || body.monthlyBudgetCents === ''
        ? null
        : Math.max(100, Math.round(Number(body.monthlyBudgetCents)))
  }
  if ('emailAccountId' in body) patch.emailAccountId = body.emailAccountId || null
  if ('meetingPageId' in body) {
    patch.meetingPageId = body.meetingPageId || null
    patch.calendarLinked = Boolean(body.meetingPageId)
  }
  if (typeof body.timezone === 'string' && body.timezone.trim()) patch.timezone = body.timezone.trim()
  if ('companyAddress' in body) patch.companyAddress = body.companyAddress?.trim() || null
  if (typeof body.autoWinDeal === 'boolean') patch.autoWinDeal = body.autoWinDeal

  if (body.status === 'running' || body.status === 'paused' || body.status === 'idle') {
    if (body.status === 'running') {
      const effectiveAccountId =
        ('emailAccountId' in patch ? (patch.emailAccountId as string | null) : agent.emailAccountId) ?? null
      if (!effectiveAccountId) {
        return NextResponse.json(
          { error: 'Select a sending email account before starting the agent.' },
          { status: 400 },
        )
      }
      const user = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { creditBalanceCents: true, bookedEnabled: true },
      })
      if (process.env.BOOKED_ALLOWLIST_ONLY === 'true' && !user?.bookedEnabled) {
        return NextResponse.json(
          { error: 'Booked Agent is currently in early-access rollout for allowlisted accounts.' },
          { status: 403 },
        )
      }
      if ((user?.creditBalanceCents ?? 0) < PRICE_CENTS.lead_researched) {
        return NextResponse.json(
          { error: 'Top up at least $0.05 in credits before starting the agent.' },
          { status: 402 },
        )
      }

      if (process.env.NODE_ENV === 'production') {
        const acc = await prisma.emailAccount.findFirst({
          where: { id: effectiveAccountId, userId: session.user.id },
        })
        if (acc) {
          const domain = acc.email.split('@')[1]?.toLowerCase() ?? ''
          const dns = await checkDomainDnsHealth(domain)
          if (!dns.spf || !dns.dmarc) {
            return NextResponse.json(
              {
                error: `Deliverability gate: ${domain} must pass SPF and DMARC before starting autonomous sends.`,
              },
              { status: 422 },
            )
          }
        }
      }

      patch.status = 'running'
      patch.pausedReason = null

      // Unpause any runs that were paused solely due to insufficient credits
      await prisma.agentRun.updateMany({
        where: { agentId: agent.id, status: 'paused', error: 'Insufficient credits' },
        data: { status: 'active', nextActionAt: new Date(), error: null },
      })
    } else {
      patch.status = body.status
      if (body.status === 'paused') {
        patch.pausedReason = typeof body.pausedReason === 'string' ? body.pausedReason : 'Paused by user'
      }
    }
  }

  await prisma.bookedAgent.update({
    where: { id: agent.id },
    data: patch,
  })

  const payload = await buildAgentDashboardPayload(session.user.id)
  return NextResponse.json(payload)
}
