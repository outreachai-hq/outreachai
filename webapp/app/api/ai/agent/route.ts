import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  generateText as completeWithFallback,
  getAvailableProviders,
  isAIProvider,
  type AIProvider,
} from '@/lib/ai'

interface WorkspaceSnapshot {
  userName: string
  plan: string
  creditBalanceCents: number
  meetingUrl: string | null
  pipeline: {
    totalCount: number
    openCount: number
    wonCount: number
    openValue: number
    wonValue: number
    topDeals: Array<{
      title: string
      value: number
      currency: string
      status: string
      stageName: string
    }>
  }
  calls: {
    totalCount: number
    avgDurationSec: number
    outcomes: Record<string, number>
    recentCalls: Array<{
      toNumber: string
      direction: string
      outcome: string | null
      durationSec: number | null
      notes: string | null
      startedAt: string
    }>
  }
  leads: {
    totalCount: number
    hotCount: number
    repliedCount: number
    topLeads: Array<{
      name: string
      company: string | null
      headline: string | null
      status: string
      score: number
    }>
  }
  campaigns: {
    totalCount: number
    activeCount: number
    sentCount: number
    repliedCount: number
    unreadInboxCount: number
    topCampaigns: Array<{ name: string; status: string; leadCount: number }>
  }
  booked: {
    configured: boolean
    name: string | null
    status: string
    targetRole: string | null
    targetRegion: string | null
    leadsResearched: number
    positiveReplies: number
    meetingsVerified: number
    totalSpendUsd: number
  }
  whatsapp: {
    chatCount: number
    messageCount: number
  }
}

function fmtCurrency(val: number, currency = 'USD'): string {
  const sym = currency.toUpperCase() === 'USD' ? '$' : `${currency.toUpperCase()} `
  return `${sym}${Math.round(val).toLocaleString()}`
}

function fmtDuration(sec: number): string {
  if (!sec || sec <= 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

async function fetchWorkspaceSnapshot(
  userId: string,
  originHint?: string,
): Promise<WorkspaceSnapshot> {
  const [
    user,
    deals,
    calls,
    callTotalCount,
    totalLeads,
    hotLeadsCount,
    repliedLeadsCount,
    topLeads,
    campaigns,
    emailsSent,
    emailsReplied,
    unreadInboxCount,
    bookedAgent,
    outcomeRows,
    meetingPage,
    waOrg,
    waInboxFallbackCount,
  ] = await Promise.all([
    prisma.user
      .findUnique({
        where: { id: userId },
        select: { name: true, email: true, plan: true, creditBalanceCents: true },
      })
      .catch(() => null),
    prisma.deal
      .findMany({
        where: { userId },
        include: { stage: { select: { name: true, type: true } } },
        orderBy: [{ value: 'desc' }, { updatedAt: 'desc' }],
        take: 40,
      })
      .catch(() => []),
    prisma.call
      .findMany({
        where: { userId },
        orderBy: { startedAt: 'desc' },
        take: 25,
      })
      .catch(() => []),
    prisma.call.count({ where: { userId } }).catch(() => 0),
    prisma.lead.count({ where: { leadList: { userId } } }).catch(() => 0),
    prisma.lead
      .count({
        where: {
          leadList: { userId },
          OR: [{ status: 'replied' }, { score: { gte: 80 } }],
        },
      })
      .catch(() => 0),
    prisma.lead
      .count({
        where: { leadList: { userId }, status: 'replied' },
      })
      .catch(() => 0),
    prisma.lead
      .findMany({
        where: { leadList: { userId } },
        orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
        take: 8,
        select: {
          firstName: true,
          lastName: true,
          company: true,
          headline: true,
          status: true,
          score: true,
        },
      })
      .catch(() => []),
    prisma.campaign
      .findMany({
        where: { userId },
        include: { _count: { select: { leads: true } } },
        orderBy: { createdAt: 'desc' },
        take: 8,
      })
      .catch(() => []),
    prisma.emailMessage.count({ where: { userId } }).catch(() => 0),
    prisma.emailMessage.count({ where: { userId, status: 'replied' } }).catch(() => 0),
    prisma.conversation.count({ where: { userId, unread: true } }).catch(() => 0),
    prisma.bookedAgent
      .findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      })
      .catch(() => null),
    prisma.outcome
      .findMany({
        where: { userId, status: { not: 'refunded' } },
        select: { type: true, amountCents: true },
      })
      .catch(() => []),
    prisma.meetingPage
      .findUnique({
        where: { userId },
        select: { slug: true, active: true },
      })
      .catch(() => null),
    prisma.wa_org
      .findUnique({
        where: { userId },
        select: { id: true },
      })
      .catch(() => null),
    prisma.conversation.count({ where: { userId, channel: 'whatsapp' } }).catch(() => 0),
  ])

  let waChatCount = waInboxFallbackCount
  let waMessageCount = 0
  if (waOrg?.id) {
    const [chatsCount, msgsCount] = await Promise.all([
      prisma.wa_chat.count({ where: { orgId: waOrg.id } }).catch(() => 0),
      prisma.wa_message.count({ where: { orgId: waOrg.id } }).catch(() => 0),
    ])
    waChatCount = Math.max(chatsCount, waInboxFallbackCount)
    waMessageCount = msgsCount
  }

  const openDeals = deals.filter((d) => d.status === 'open')
  const wonDeals = deals.filter((d) => d.status === 'won')
  const openValue = openDeals.reduce((sum, d) => sum + (d.value ?? 0), 0)
  const wonValue = wonDeals.reduce((sum, d) => sum + (d.value ?? 0), 0)

  const callOutcomes: Record<string, number> = {}
  let durationSum = 0
  let durationCount = 0
  for (const c of calls) {
    const key = c.outcome || c.status || 'logged'
    callOutcomes[key] = (callOutcomes[key] ?? 0) + 1
    if (typeof c.durationSec === 'number' && c.durationSec > 0) {
      durationSum += c.durationSec
      durationCount++
    }
  }
  const avgDurationSec = durationCount > 0 ? Math.round(durationSum / durationCount) : 0

  let leadsResearched = 0
  let positiveReplies = 0
  let meetingsVerified = 0
  let totalOutcomeCents = 0
  for (const o of outcomeRows) {
    totalOutcomeCents += o.amountCents
    if (o.type === 'lead_researched') leadsResearched++
    else if (o.type === 'positive_reply') positiveReplies++
    else if (o.type === 'meeting_verified') meetingsVerified++
  }

  const appBase = (originHint || process.env.NEXT_PUBLIC_APP_URL || 'https://outreachai.in').replace(
    /\/$/,
    '',
  )
  const meetingUrl = meetingPage?.slug ? `${appBase}/meet/${meetingPage.slug}` : null

  return {
    userName: user?.name || user?.email?.split('@')[0] || 'there',
    plan: user?.plan || 'free',
    creditBalanceCents: user?.creditBalanceCents ?? 0,
    meetingUrl,
    pipeline: {
      totalCount: deals.length,
      openCount: openDeals.length,
      wonCount: wonDeals.length,
      openValue,
      wonValue,
      topDeals: deals.slice(0, 5).map((d) => ({
        title: d.title,
        value: d.value ?? 0,
        currency: d.currency || 'USD',
        status: d.status,
        stageName: d.stage?.name || 'Pipeline',
      })),
    },
    calls: {
      totalCount: Math.max(callTotalCount, calls.length),
      avgDurationSec,
      outcomes: callOutcomes,
      recentCalls: calls.slice(0, 5).map((c) => ({
        toNumber: c.toNumber,
        direction: c.direction,
        outcome: c.outcome,
        durationSec: c.durationSec,
        notes: c.notes,
        startedAt: c.startedAt.toISOString(),
      })),
    },
    leads: {
      totalCount: totalLeads,
      hotCount: hotLeadsCount,
      repliedCount: repliedLeadsCount,
      topLeads: topLeads.map((l) => ({
        name: [l.firstName, l.lastName].filter(Boolean).join(' ').trim() || 'Prospect',
        company: l.company,
        headline: l.headline,
        status: l.status,
        score: l.score,
      })),
    },
    campaigns: {
      totalCount: campaigns.length,
      activeCount: campaigns.filter((c) => c.status === 'active').length,
      sentCount: emailsSent,
      repliedCount: emailsReplied,
      unreadInboxCount,
      topCampaigns: campaigns.slice(0, 4).map((c) => ({
        name: c.name,
        status: c.status,
        leadCount: c._count.leads,
      })),
    },
    booked: {
      configured: Boolean(bookedAgent),
      name: bookedAgent?.name ?? null,
      status: bookedAgent?.status ?? 'idle',
      targetRole: bookedAgent?.targetRole ?? null,
      targetRegion: bookedAgent?.targetRegion ?? null,
      leadsResearched,
      positiveReplies,
      meetingsVerified,
      totalSpendUsd: Math.round(totalOutcomeCents) / 100,
    },
    whatsapp: {
      chatCount: waChatCount,
      messageCount: waMessageCount,
    },
  }
}

function buildSystemPrompt(snap: WorkspaceSnapshot, targetListContext?: string): string {
  const topDealsText =
    snap.pipeline.topDeals.length > 0
      ? snap.pipeline.topDeals
          .map(
            (d) =>
              `- ${d.title}: ${fmtCurrency(d.value, d.currency)} (${d.stageName}, ${d.status})`,
          )
          .join('\n')
      : '- No deals in pipeline yet'

  const topLeadsText =
    snap.leads.topLeads.length > 0
      ? snap.leads.topLeads
          .slice(0, 5)
          .map(
            (l) =>
              `- ${l.name}${l.company ? ` at ${l.company}` : ''} — ICP ${l.score}/100 (${l.status})`,
          )
          .join('\n')
      : '- No leads imported yet'

  const recentCallsText =
    snap.calls.recentCalls.length > 0
      ? snap.calls.recentCalls
          .map(
            (c) =>
              `- ${c.direction} call to ${c.toNumber}: outcome=${c.outcome || 'completed'}, duration=${fmtDuration(c.durationSec ?? 0)}${c.notes ? ` ("${c.notes}")` : ''}`,
          )
          .join('\n')
      : '- No calls logged yet'

  return [
    `You are the OutreachAI Sales Copilot & Workspace Intelligence Agent assisting ${snap.userName}.`,
    'Ground all answers in the live workspace data below whenever the user asks about their pipeline, calls, leads, campaigns, WhatsApp, or Booked Agent.',
    'When asked to write outreach copy (cold email, LinkedIn DM, WhatsApp message, InMail, or follow-up), write crisp, human, high-converting copy without clichés.',
    snap.meetingUrl ? `User booking link: ${snap.meetingUrl}` : '',
    targetListContext ? `Selected Target Audience: ${targetListContext}` : '',
    '',
    '=== LIVE WORKSPACE TELEMETRY ===',
    `Plan: ${snap.plan.toUpperCase()} | Prepaid Wallet: $${(snap.creditBalanceCents / 100).toFixed(2)}`,
    `Pipeline: ${snap.pipeline.totalCount} total deals (${snap.pipeline.openCount} open worth ${fmtCurrency(snap.pipeline.openValue)}, ${snap.pipeline.wonCount} won worth ${fmtCurrency(snap.pipeline.wonValue)})`,
    `Top Deals:\n${topDealsText}`,
    `Calls: ${snap.calls.totalCount} logged | Avg duration: ${fmtDuration(snap.calls.avgDurationSec)} | Outcomes: ${JSON.stringify(snap.calls.outcomes)}`,
    `Recent Calls:\n${recentCallsText}`,
    `Leads: ${snap.leads.totalCount} total | ${snap.leads.hotCount} hot/high-intent | ${snap.leads.repliedCount} replied`,
    `Top Prospects:\n${topLeadsText}`,
    `Campaigns: ${snap.campaigns.totalCount} (${snap.campaigns.activeCount} active) | ${snap.campaigns.sentCount} emails sent | ${snap.campaigns.repliedCount} replies | ${snap.campaigns.unreadInboxCount} unread inbox threads`,
    `WhatsApp Hub: ${snap.whatsapp.chatCount} active chats | ${snap.whatsapp.messageCount} messages`,
    `Booked Autonomous Agent: status=${snap.booked.status}${snap.booked.targetRole ? ` | ICP="${snap.booked.targetRole}" (${snap.booked.targetRegion || 'Global'})` : ''} | ${snap.booked.leadsResearched} researched, ${snap.booked.positiveReplies} positive replies, ${snap.booked.meetingsVerified} verified meetings ($${snap.booked.totalSpendUsd.toFixed(2)} outcome spend)`,
  ]
    .filter(Boolean)
    .join('\n')
}

function buildBuiltInWorkspaceResponse(
  prompt: string,
  snap: WorkspaceSnapshot,
  targetListName?: string,
): string {
  const q = prompt.toLowerCase()
  const bookingLine = snap.meetingUrl || 'https://outreachai.in/booked'

  // 1. Outreach Copywriting / Drafting requests
  const isDraftingRequest =
    /\b(write|draft|create|generate|compose|improve|rewrite)\b/.test(q) &&
    /\b(email|linkedin|connection|note|inmail|opener|openers|follow-up|followup|outreach|message|dm|sequence|template)\b/.test(
      q,
    )

  if (isDraftingRequest) {
    if (/\bopener|openers\b/.test(q)) {
      const sampleLeads = snap.leads.topLeads.slice(0, 5)
      const audienceTag = targetListName ? ` for **${targetListName}**` : ''
      if (sampleLeads.length > 0) {
        const lines = sampleLeads.map((l, idx) => {
          const co = l.company ? ` at **${l.company}**` : ''
          const role = l.headline ? ` (${l.headline})` : ''
          return `${idx + 1}. **${l.name}**${co}${role}:\n   "Hi ${l.name.split(' ')[0]}, noticed your recent focus${l.company ? ` scaling ${l.company}` : ''} — teams in your space are cutting manual outbound prep by 70% while keeping every touchpoint human."`
        })
        return `### 5 Personalized Openers Grounded in Your Workspace Leads${audienceTag}\n\n${lines.join('\n\n')}\n\n*Tip: Click **Save as Template** or **Send to Outreach Queue** below to deploy any of these.*`
      }
      return [
        `### 5 Personalized Fintech & SaaS Openers${audienceTag}`,
        '1. "Noticed your team is expanding payment infrastructure this quarter — curious how you are keeping reconciliation automated across regions?"',
        '2. "Saw your recent post on scaling GTM efficiency without adding SDR headcount — resonated with what we are seeing across Series A/B fintechs."',
        '3. "Congrats on the recent product momentum — quick question on how your rev-ops stack handles multi-channel LinkedIn + WhatsApp follow-ups today?"',
        '4. "Most treasury & finance leads we speak with lose 6+ hours/week chasing unverified calendar holds — built a quick benchmark you might find useful."',
        '5. "Loved your perspective on lean engineering velocity — open to a 15-min swap on how autonomous reply qualification is working for peer teams?"',
      ].join('\n\n')
    }

    if (/\blinkedin\b|\bconnection note\b/.test(q) && !/\binmail\b/.test(q)) {
      const lead = snap.leads.topLeads[0]
      const first = lead ? lead.name.split(' ')[0] : '{{firstName}}'
      const co = lead?.company || '{{company}}'
      return [
        `Hi ${first}, noticed your work leading engineering & product initiatives${co !== '{{company}}' ? ` at ${co}` : ''} — really admire the velocity. Would love to connect and share a quick idea on autonomous outbound qualification. Open to a brief 15-min chat? ${bookingLine}`,
      ].join('\n')
    }

    if (/\bwhatsapp\b/.test(q)) {
      const lead = snap.leads.topLeads[0]
      const first = lead ? lead.name.split(' ')[0] : '{{firstName}}'
      return `Hi ${first}! Quick follow-up from our side — happy to walk through a 15-min live demo tailored to your team whenever convenient. Feel free to grab any slot here: ${bookingLine}`
    }

    if (/\bfollow-up\b|\bfollowup\b|\bopened\b/.test(q)) {
      return [
        'Subject: Quick resource + worth a 15-min chat?',
        '',
        'Hi {{firstName}},',
        '',
        'Noticed you had a chance to glance at my earlier note — wanted to share the short version without cluttering your inbox.',
        '',
        'We help lean GTM teams turn outbound prospects into calendar-verified meetings across Email, LinkedIn, and WhatsApp — paying only for verified outcomes.',
        '',
        `If this is on your radar for this quarter, grab any 15-minute slot here: ${bookingLine}`,
        '',
        'Best,',
        snap.userName,
      ].join('\n')
    }

    if (/\binmail\b|\brecruiter\b/.test(q)) {
      return [
        'Subject: Quick question on your outbound pipeline workflow',
        '',
        'Hi {{firstName}},',
        '',
        'Saw your profile and how actively you connect with high-growth technical & GTM leaders. Built something that automates multi-channel prospect research and reply booking so you spend time only on warm conversations.',
        '',
        `Open to a quick 15-minute walkthrough this week? You can pick any time here: ${bookingLine}`,
        '',
        'Best,',
        snap.userName,
      ].join('\n')
    }

    // Default cold email draft
    return [
      'Subject: Scaling qualified pipeline without extra SDR busywork',
      '',
      'Hi {{firstName}},',
      '',
      `Noticed your recent momentum${targetListName ? ` (${targetListName})` : ''} and wanted to reach out directly. Most Series A/B founders tell us their biggest bottleneck isn't lead volume — it's turning cold touches into verified discovery calls without burning domain reputation.`,
      '',
      'With OutreachAI, autonomous prospect scoring, LinkedIn + WhatsApp + Email sequences, and calendar-verified booking run in one loop.',
      '',
      `Open to a 15-minute walkthrough this week? Grab any slot that works best: ${bookingLine}`,
      '',
      'Best,',
      snap.userName,
    ].join('\n')
  }

  // 2. Live Workspace Telemetry Queries (supports compound multi-topic questions!)
  const sections: string[] = []
  const asksPipeline = /\b(pipeline|deal|deals|revenue|won|stage|crm|forecast)\b/.test(q)
  const asksCalls = /\b(call|calls|dial|phone|voicemail|callback|duration)\b/.test(q)
  const asksLeads = /\b(lead|leads|prospect|prospects|hot|replied|icp|prioritize)\b/.test(q)
  const asksWhatsApp = /\b(whatsapp|wa\b|broadcast|chat|threads)\b/.test(q)
  const asksBooked = /\b(booked|credit|credits|wallet|balance|outcome|outcomes|meter|autonomous)\b/.test(q)
  const asksCampaigns = /\b(campaign|campaigns|sequence|sequences|inbox|unread)\b/.test(q)

  if (asksPipeline) {
    const dealBullets =
      snap.pipeline.topDeals.length > 0
        ? snap.pipeline.topDeals
            .map(
              (d) =>
                `- **${d.title}** — **${fmtCurrency(d.value, d.currency)}** · *${d.stageName}* (${d.status === 'won' ? 'Closed Won ✓' : 'Open'})`,
            )
            .join('\n')
        : '- No deals created yet — promote warm conversations from `/inbox` or `/hot-leads` in 1 click.'

    sections.push(
      [
        '### 📊 Pipeline & Revenue Summary',
        `- **Total Deals:** ${snap.pipeline.totalCount} (${snap.pipeline.openCount} open · ${snap.pipeline.wonCount} won)`,
        `- **Open Pipeline Value:** **${fmtCurrency(snap.pipeline.openValue)}**`,
        `- **Closed-Won Revenue:** **${fmtCurrency(snap.pipeline.wonValue)}**`,
        '',
        '**Top Deals:**',
        dealBullets,
      ].join('\n'),
    )
  }

  if (asksCalls) {
    const outcomeSummary =
      Object.keys(snap.calls.outcomes).length > 0
        ? Object.entries(snap.calls.outcomes)
            .map(([k, v]) => `${k.replace(/_/g, ' ')}: **${v}**`)
            .join(' · ')
        : 'No call outcomes logged yet'
    const callBullets =
      snap.calls.recentCalls.length > 0
        ? snap.calls.recentCalls
            .map(
              (c) =>
                `- **${c.toNumber}** (${c.direction}) — *${(c.outcome || 'completed').replace(/_/g, ' ')}* · ${fmtDuration(c.durationSec ?? 0)}${c.notes ? ` — "${c.notes}"` : ''}`,
            )
            .join('\n')
        : '- No recent calls logged yet — launch `/calls` from any Inbox thread to log your first call.'

    sections.push(
      [
        '### 📞 Recent Calls & Outcomes',
        `- **Total Calls Logged:** ${snap.calls.totalCount} · **Avg Duration:** ${fmtDuration(snap.calls.avgDurationSec)}`,
        `- **Outcome Breakdown:** ${outcomeSummary}`,
        '',
        '**Latest Call Activity:**',
        callBullets,
      ].join('\n'),
    )
  }

  if (asksLeads) {
    const leadBullets =
      snap.leads.topLeads.length > 0
        ? snap.leads.topLeads
            .slice(0, 5)
            .map(
              (l) =>
                `- **${l.name}**${l.company ? ` (${l.company})` : ''} — ICP **${l.score}/100** · Status: *${l.status}*`,
            )
            .join('\n')
        : '- No leads imported yet — run Auto-Prospect in `/leads` or launch `/booked`.'

    sections.push(
      [
        '### 🔥 Leads & High-Intent Prospects',
        `- **Total Workspace Leads:** ${snap.leads.totalCount} · **Hot / High-Score (80+):** ${snap.leads.hotCount} · **Replied:** ${snap.leads.repliedCount}`,
        `- **Unread Unified Inbox Threads:** ${snap.campaigns.unreadInboxCount}`,
        '',
        '**Priority Leads to Action Today:**',
        leadBullets,
      ].join('\n'),
    )
  }

  if (asksWhatsApp) {
    sections.push(
      [
        '### 💬 WhatsApp Messaging Hub',
        `- **Active WhatsApp Chats:** ${snap.whatsapp.chatCount} · **Messages Logged:** ${snap.whatsapp.messageCount}`,
        `- **Suggested Quick Follow-Up:** *"Hi {{firstName}}! Following up briefly — happy to walk through a 15-min overview tailored to your team. Grab any slot here: ${bookingLine}"*`,
      ].join('\n'),
    )
  }

  if (asksBooked) {
    sections.push(
      [
        '### 🤖 Booked AI Agent & Wallet',
        `- **Agent Status:** **${snap.booked.status.toUpperCase()}**${snap.booked.targetRole ? ` · Target ICP: *${snap.booked.targetRole}* (${snap.booked.targetRegion || 'Global'})` : ''}`,
        `- **Prepaid Credit Balance:** **$${(snap.creditBalanceCents / 100).toFixed(2)}** (${snap.plan.toUpperCase()} plan)`,
        `- **Verified Outcomes:** ${snap.booked.leadsResearched} leads researched · ${snap.booked.positiveReplies} positive replies · **${snap.booked.meetingsVerified} verified meetings** ($${snap.booked.totalSpendUsd.toFixed(2)} total outcome spend)`,
      ].join('\n'),
    )
  }

  if (asksCampaigns) {
    sections.push(
      [
        '### 📬 Campaigns & Unified Inbox',
        `- **Campaigns:** ${snap.campaigns.totalCount} total (${snap.campaigns.activeCount} active) · **Emails Sent:** ${snap.campaigns.sentCount} · **Replies:** ${snap.campaigns.repliedCount}`,
        `- **Unread Conversations:** ${snap.campaigns.unreadInboxCount} open in Unified Inbox`,
      ].join('\n'),
    )
  }

  if (sections.length > 0) {
    const nextAction =
      snap.campaigns.unreadInboxCount > 0
        ? `Reply to **${snap.campaigns.unreadInboxCount} unread thread(s)** in \`/inbox\` using **AI Suggest** to convert warm replies into booked meetings.`
        : snap.pipeline.openCount > 0
          ? `Follow up on your **${snap.pipeline.openCount} open pipeline deal(s)** (${fmtCurrency(snap.pipeline.openValue)}) with a booking link or Stripe Payment Link.`
          : `Trigger a **Booked Agent** run or send a multi-channel batch to build fresh pipeline.`

    return `${sections.join('\n\n')}\n\n**Recommended Next Step:** ${nextAction}`
  }

  // 3. Comprehensive Executive Workspace Briefing fallback
  return [
    `### ⚡ Live Workspace Intelligence Briefing (${snap.userName})`,
    `- **Pipeline:** **${snap.pipeline.openCount} open deals** worth **${fmtCurrency(snap.pipeline.openValue)}** · **${snap.pipeline.wonCount} won** (${fmtCurrency(snap.pipeline.wonValue)})`,
    `- **Leads & Inbox:** **${snap.leads.totalCount} leads** (${snap.leads.hotCount} hot, ${snap.leads.repliedCount} replied) · **${snap.campaigns.unreadInboxCount} unread** inbox threads`,
    `- **Calls:** **${snap.calls.totalCount} calls** logged (avg duration ${fmtDuration(snap.calls.avgDurationSec)})`,
    `- **WhatsApp Hub:** **${snap.whatsapp.chatCount} active chats** · ${snap.whatsapp.messageCount} messages synced`,
    `- **Booked Agent:** **${snap.booked.status.toUpperCase()}** · ${snap.booked.meetingsVerified} verified meetings, ${snap.booked.positiveReplies} positive replies · Wallet **$${(snap.creditBalanceCents / 100).toFixed(2)}**`,
    '',
    '**Ask me anything specific**, such as:',
    '- *"Summarize my pipeline and recent calls"*',
    '- *"Which hot leads replied recently and who should I prioritize?"*',
    '- *"Write a cold outreach email for a Series A fintech founder"*',
  ].join('\n')
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = session.user.id
  const [providers, snapshot] = await Promise.all([
    getAvailableProviders(userId),
    fetchWorkspaceSnapshot(userId, req.nextUrl.origin),
  ])

  return NextResponse.json({
    configuredProviders: providers,
    mode: providers.length > 0 ? 'llm' : 'builtin_workspace_ai',
    capabilities: {
      pipeline: { count: snapshot.pipeline.totalCount, openValue: snapshot.pipeline.openValue },
      calls: { count: snapshot.calls.totalCount },
      leads: { count: snapshot.leads.totalCount, hotCount: snapshot.leads.hotCount },
      whatsapp: { chatCount: snapshot.whatsapp.chatCount },
      booked: {
        status: snapshot.booked.status,
        meetingsVerified: snapshot.booked.meetingsVerified,
        balanceUsd: Number((snapshot.creditBalanceCents / 100).toFixed(2)),
      },
    },
  })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = session.user.id
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const rawMessage = typeof body.message === 'string' ? body.message.trim() : ''
  if (!rawMessage) {
    return NextResponse.json({ error: 'message is required' }, { status: 400 })
  }

  const leadListName =
    typeof body.leadListName === 'string' && body.leadListName.trim()
      ? body.leadListName.trim()
      : undefined
  const history: Array<{ role: string; content: string }> = Array.isArray(body.history)
    ? body.history
        .filter(
          (m: unknown): m is { role: string; content: string } =>
            Boolean(
              m &&
                typeof m === 'object' &&
                typeof (m as { content?: unknown }).content === 'string',
            ),
        )
        .slice(-6)
    : []

  const [providers, snapshot] = await Promise.all([
    getAvailableProviders(userId),
    fetchWorkspaceSnapshot(userId, req.nextUrl.origin),
  ])

  if (providers.length > 0) {
    const requestedProvider: AIProvider | undefined = isAIProvider(body.provider)
      ? body.provider
      : undefined
    const systemPrompt = buildSystemPrompt(snapshot, leadListName)
    const conversationTranscript =
      history.length > 0
        ? `Recent conversation:\n${history.map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`).join('\n\n')}\n\nUser request: ${rawMessage}`
        : rawMessage

    try {
      const llmReply = await completeWithFallback(conversationTranscript, {
        systemPrompt,
        maxTokens: 700,
        userId,
        provider: requestedProvider,
      })
      if (llmReply?.trim()) {
        return NextResponse.json({
          reply: llmReply.trim(),
          mode: 'llm',
          configuredProviders: providers,
        })
      }
    } catch {
      // Gracefully fall back to Built-in Workspace Intelligence below if external API key fails
    }
  }

  const builtInReply = buildBuiltInWorkspaceResponse(rawMessage, snapshot, leadListName)
  return NextResponse.json({
    reply: builtInReply,
    mode: 'builtin_workspace_ai',
    configuredProviders: providers,
  })
}
