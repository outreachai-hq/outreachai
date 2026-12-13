import type { Session } from 'next-auth'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import { ensureDefaultPipelineForUser } from '@/lib/booked/meetings'

export const PUBLIC_JUDGE_EMAIL = 'demo@booked.agent'
export const DEMO_USER_PASSWORD = 'BookedDemo123!'

const PRO_ENTITLEMENT_KEYS = [
  'booked_pro_autopilot',
  'booked_pro_scale_volume',
  'booked_pro_unlimited_agents',
]

const seededUsersCache = new Set<string>()
let inflightSeed: Promise<void> | null = null

function isLiveStripeKeyActive(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return Boolean(key && key.startsWith('sk_live_'))
}

async function seedJudgeWorkspaceOnce(userId: string): Promise<void> {
  if (seededUsersCache.has(userId)) return

  const existingAgents = await prisma.bookedAgent.count({ where: { userId } })
  if (existingAgents > 0) {
    seededUsersCache.add(userId)
    return
  }

  // Ensure Booked Pro entitlements & healthy prepaid credit balance
  await prisma.user.update({
    where: { id: userId },
    data: {
      plan: 'pro',
      bookedEnabled: true,
      onboardingCompleted: true,
      activeEntitlements: PRO_ENTITLEMENT_KEYS,
      creditBalanceCents: 9796,
    },
  })

  const emailAcct = await prisma.emailAccount.create({
    data: {
      userId,
      provider: 'smtp',
      name: 'Booked Autonomous Sender',
      email: 'agent@booked.agent',
      smtpHost: 'smtp.booked.agent',
      smtpPort: 587,
      smtpUser: 'agent@booked.agent',
      smtpPass: 'demo',
      imapHost: 'imap.booked.agent',
      imapPort: 993,
      isDefault: true,
    },
  })

  const slug = `booked-intro-${userId.slice(-6)}`
  const meetingPage = await prisma.meetingPage
    .upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        slug,
        title: '20-Min Discovery Call',
        duration: 20,
        timezone: 'Asia/Singapore',
        weeklyHours: {
          mon: [[9, 17]],
          tue: [[9, 17]],
          wed: [[9, 17]],
          thu: [[9, 17]],
          fri: [[9, 17]],
        },
        active: true,
      },
    })
    .catch(() => null)

  const leadList = await prisma.leadList.create({
    data: { userId, name: 'Global Fintech & SaaS Decision Makers' },
  })

  const [lead1, lead2, lead3] = await Promise.all([
    prisma.lead.create({
      data: {
        leadListId: leadList.id,
        firstName: 'Elena',
        lastName: 'Rostova',
        email: 'elena.rostova@nordpay.eu',
        company: 'NordPay EU',
        headline: 'VP Payments Infrastructure',
        score: 94,
        status: 'replied',
      },
    }),
    prisma.lead.create({
      data: {
        leadListId: leadList.id,
        firstName: 'Marcus',
        lastName: 'Vance',
        email: 'marcus@cloudledger.sg',
        company: 'CloudLedger SG',
        headline: 'Head of Treasury & Settlement',
        score: 89,
        status: 'replied',
      },
    }),
    prisma.lead.create({
      data: {
        leadListId: leadList.id,
        firstName: 'Priya',
        lastName: 'Nair',
        email: 'priya.nair@apextreasury.io',
        company: 'Apex Treasury US',
        headline: 'VP Finance Operations',
        score: 86,
        status: 'contacted',
      },
    }),
  ])

  await prisma.contact.createMany({
    data: [
      {
        userId,
        profileId: `demo-elena-${userId.slice(-4)}`,
        name: 'Elena Rostova',
        email: 'elena.rostova@nordpay.eu',
        company: 'NordPay EU',
        headline: 'VP Payments Infrastructure',
        status: 'replied',
      },
      {
        userId,
        profileId: `demo-marcus-${userId.slice(-4)}`,
        name: 'Marcus Vance',
        email: 'marcus@cloudledger.sg',
        company: 'CloudLedger SG',
        headline: 'Head of Treasury & Settlement',
        status: 'replied',
      },
    ],
    skipDuplicates: true,
  })

  const agent = await prisma.bookedAgent.create({
    data: {
      userId,
      name: 'Global Enterprise AI Sales Agent',
      targetRole: 'VP Payments / Head of Treasury / CFO',
      targetRegion: 'US, EU & Singapore',
      targetKeywords: ['payments', 'reconciliation', 'multi-currency'],
      emailAccountId: emailAcct.id,
      meetingPageId: meetingPage?.id ?? null,
      mode: 'autopilot',
      dailyNewLeads: 150,
      monthlyBudgetCents: 25000,
      offerBrief: 'Autonomous outbound prospecting and verified calendar meeting booking.',
      status: 'running',
      lastTickAt: new Date(Date.now() - 45_000),
      totalSpent: 27.05,
      leadsResearched: 48,
      repliesReceived: 6,
      meetingsBooked: 2,
    },
  })

  const [run1, run2, run3] = await Promise.all([
    prisma.agentRun.create({
      data: {
        agentId: agent.id,
        leadId: lead1.id,
        status: 'completed',
        currentStep: 'meeting_verified',
        emailSubject: 'Automated multi-currency settlement audit at NordPay',
        replyClass: 'interested',
        meetingVerified: true,
        meetingTime: new Date(Date.now() - 2 * 3600_000),
      },
    }),
    prisma.agentRun.create({
      data: {
        agentId: agent.id,
        leadId: lead2.id,
        status: 'active',
        currentStep: 'booking',
        emailSubject: 'Cross-border treasury reconciliation for CloudLedger SG',
        replyClass: 'interested',
      },
    }),
    prisma.agentRun.create({
      data: {
        agentId: agent.id,
        leadId: lead3.id,
        status: 'active',
        currentStep: 'waiting_reply',
        emailSubject: 'Reducing payout FX leakage at Apex Treasury',
      },
    }),
  ])

  if (meetingPage) {
    const start1 = new Date(Date.now() - 2 * 3600_000)
    const start2 = new Date(Date.now() + 24 * 3600_000)
    await prisma.booking
      .createMany({
        data: [
          {
            meetingPageId: meetingPage.id,
            guestName: 'Elena Rostova (NordPay EU)',
            guestEmail: 'elena.rostova@nordpay.eu',
            startAt: start1,
            endAt: new Date(start1.getTime() + 20 * 60_000),
            status: 'confirmed',
            agentRunId: run1.id,
            notes: 'Verified calendar attendance — $25.00 outcome metered via Stripe Billing.',
          },
          {
            meetingPageId: meetingPage.id,
            guestName: 'Marcus Vance (CloudLedger SG)',
            guestEmail: 'marcus@cloudledger.sg',
            startAt: start2,
            endAt: new Date(start2.getTime() + 20 * 60_000),
            status: 'confirmed',
            notes: 'Upcoming discovery call booked autonomously by Booked.',
          },
        ],
        skipDuplicates: true,
      })
      .catch(() => null)
  }

  const [o1, o2, o3] = await Promise.all([
    prisma.outcome.create({
      data: {
        userId,
        agentRunId: run1.id,
        type: 'meeting_verified',
        amount: 25,
        amountCents: 2500,
        status: 'charged',
        stripeSyncedAt: new Date(),
      },
    }),
    prisma.outcome.create({
      data: {
        userId,
        agentRunId: run2.id,
        type: 'positive_reply',
        amount: 2,
        amountCents: 200,
        status: 'charged',
        stripeSyncedAt: new Date(),
      },
    }),
    prisma.outcome.create({
      data: {
        userId,
        agentRunId: run3.id,
        type: 'lead_researched',
        amount: 0.05,
        amountCents: 5,
        status: 'charged',
        stripeSyncedAt: new Date(),
      },
    }),
  ])

  await prisma.creditLedger.createMany({
    data: [
      {
        userId,
        amountCents: 12500,
        kind: 'topup',
        description: 'Prepaid Stripe Credit Grant ($125.00)',
        balanceAfterCents: 12500,
      },
      {
        userId,
        amountCents: -5,
        kind: 'outcome',
        description: 'Lead Researched (Apex Treasury US)',
        outcomeId: o3.id,
        balanceAfterCents: 12495,
      },
      {
        userId,
        amountCents: -200,
        kind: 'outcome',
        description: 'Positive Reply (CloudLedger SG)',
        outcomeId: o2.id,
        balanceAfterCents: 12295,
      },
      {
        userId,
        amountCents: -2500,
        kind: 'outcome',
        description: 'Verified Meeting (NordPay EU)',
        outcomeId: o1.id,
        balanceAfterCents: 9796,
      },
    ],
  })

  const pipeline = await ensureDefaultPipelineForUser(userId)
  const proposalStage =
    pipeline.stages.find((s) => /meeting\s*held|meeting\s*booked/i.test(s.name)) ??
    pipeline.stages[0]
  const wonStage = pipeline.stages.find((s) => s.type === 'won') ?? pipeline.stages[0]

  if (proposalStage && wonStage) {
    await prisma.deal.createMany({
      data: [
        {
          userId,
          pipelineId: pipeline.id,
          stageId: proposalStage.id,
          title: 'NordPay EU — Enterprise Multi-Currency Suite',
          value: 2500,
          currency: 'USD',
          probability: 80,
          status: 'open',
        },
        {
          userId,
          pipelineId: pipeline.id,
          stageId: wonStage.id,
          title: 'CloudLedger SG — Annual Treasury Automation',
          value: 4800,
          currency: 'USD',
          probability: 100,
          status: 'won',
          wonAt: new Date(),
        },
      ],
    })
  }

  seededUsersCache.add(userId)
}

export async function ensureDemoUserProvisioned() {
  let user = await prisma.user.findUnique({
    where: { email: PUBLIC_JUDGE_EMAIL },
    select: { id: true, email: true, name: true, plan: true, password: true },
  })

  const passwordHash = await bcrypt.hash(DEMO_USER_PASSWORD, 10)

  if (!user) {
    try {
      user = await prisma.user.create({
        data: {
          email: PUBLIC_JUDGE_EMAIL,
          password: passwordHash,
          name: 'Booked Demo User',
          plan: 'pro',
          creditBalanceCents: 9796,
          activeEntitlements: PRO_ENTITLEMENT_KEYS,
          bookedEnabled: true,
          onboardingCompleted: true,
        },
        select: { id: true, email: true, name: true, plan: true, password: true },
      })
    } catch {
      user = await prisma.user.findUnique({
        where: { email: PUBLIC_JUDGE_EMAIL },
        select: { id: true, email: true, name: true, plan: true, password: true },
      })
    }
  } else if (!user.password) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { password: passwordHash },
      select: { id: true, email: true, name: true, plan: true, password: true },
    })
  }

  if (!user) return null

  if (!seededUsersCache.has(user.id)) {
    if (!inflightSeed) {
      inflightSeed = seedJudgeWorkspaceOnce(user.id).finally(() => {
        inflightSeed = null
      })
    }
    await inflightSeed.catch((err) => {
      console.error('[judgeSandbox] seed warning:', err)
    })
  }

  return user
}

/**
 * Returns a seeded, zero-login Hackathon Judge Sandbox session across all pages & API routes
 * when Stripe is in Test Mode (`sk_test_...` or unset). Strictly returns `null` if a live
 * `sk_live_...` Stripe key is ever configured, or during unit tests.
 */
export async function getPublicJudgeSandboxSession(): Promise<Session | null> {
  if (
    process.env.VITEST ||
    process.env.NODE_ENV === 'test' ||
    process.env.NEXT_PHASE === 'phase-production-build' ||
    !cleanEnvSecret(process.env.DATABASE_URL)
  ) {
    return null
  }
  if (isLiveStripeKeyActive()) {
    return null
  }

  const user = await ensureDemoUserProvisioned().catch(() => null)
  if (!user) return null

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name || 'Booked Demo User',
      plan: user.plan,
      isAdmin: false,
    },
    expires: new Date(Date.now() + 24 * 3600_000).toISOString(),
  }
}
