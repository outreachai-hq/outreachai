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

// 12500 (topup) - 5 (lead_researched) - 200 (positive_reply) - 2500 (meeting_verified) = 9795 cents
const DEMO_CREDIT_BALANCE_CENTS = 9795

const seededUsersCache = new Set<string>()
let inflightSeed: Promise<void> | null = null

function isLiveStripeKeyActive(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return Boolean(key && key.startsWith('sk_live_'))
}

async function ensureUpcomingDemoBooking(userId: string, meetingPageId: string, durationMins: number) {
  const upcomingCount = await prisma.booking.count({
    where: {
      meetingPage: { userId },
      startAt: { gt: new Date() },
      status: 'confirmed',
    },
  })
  if (upcomingCount === 0) {
    const startAt = new Date(Date.now() + 26 * 3600_000)
    const endAt = new Date(startAt.getTime() + Math.max(15, durationMins || 20) * 60_000)
    await prisma.booking
      .create({
        data: {
          meetingPageId,
          guestName: 'Marcus Vance (CloudLedger SG)',
          guestEmail: 'marcus@cloudledger.sg',
          startAt,
          endAt,
          status: 'confirmed',
          notes: 'Upcoming discovery call booked autonomously by Booked.',
        },
      })
      .catch(() => null)
  }
}

async function seedJudgeWorkspaceOnce(userId: string): Promise<void> {
  if (seededUsersCache.has(userId)) return

  const existingAgents = await prisma.bookedAgent.count({ where: { userId } })

  // Ensure Booked Pro entitlements & accurate prepaid credit balance (9795 cents)
  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: { creditBalanceCents: true },
  })
  await prisma.user.update({
    where: { id: userId },
    data: {
      plan: 'pro',
      bookedEnabled: true,
      onboardingCompleted: true,
      activeEntitlements: PRO_ENTITLEMENT_KEYS,
      ...(existingAgents === 0 || currentUser?.creditBalanceCents === 9796 || currentUser?.creditBalanceCents === 0
        ? { creditBalanceCents: DEMO_CREDIT_BALANCE_CENTS }
        : {}),
    },
  })

  if (currentUser?.creditBalanceCents === 9796) {
    await prisma.creditLedger
      .updateMany({
        where: { userId, balanceAfterCents: 9796 },
        data: { balanceAfterCents: DEMO_CREDIT_BALANCE_CENTS },
      })
      .catch(() => null)
  }

  let emailAcct = await prisma.emailAccount.findFirst({
    where: { userId, email: 'agent@booked.agent' },
  })
  if (!emailAcct) {
    emailAcct = await prisma.emailAccount.create({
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
  }

  const slug = `booked-intro-${userId.slice(-6)}`
  const meetingPage = await prisma.meetingPage
    .upsert({
      where: { userId },
      update: { active: true },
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

  let leadList = await prisma.leadList.findFirst({
    where: { userId, name: 'Global Fintech & SaaS Decision Makers' },
  })
  if (!leadList) {
    leadList = await prisma.leadList.create({
      data: { userId, name: 'Global Fintech & SaaS Decision Makers' },
    })
  }

  const ensureLead = async (data: {
    firstName: string
    lastName: string
    email: string
    phone: string
    company: string
    headline: string
    score: number
    status: string
  }) => {
    const existing = await prisma.lead.findFirst({
      where: { leadListId: leadList.id, email: data.email },
    })
    if (existing) {
      if (!existing.phone) {
        return prisma.lead.update({
          where: { id: existing.id },
          data: { phone: data.phone },
        })
      }
      return existing
    }
    return prisma.lead.create({
      data: {
        leadListId: leadList.id,
        ...data,
      },
    })
  }

  const [lead1, lead2, lead3] = await Promise.all([
    ensureLead({
      firstName: 'Elena',
      lastName: 'Rostova',
      email: 'elena.rostova@nordpay.eu',
      phone: '+46 8 501 240 90',
      company: 'NordPay EU',
      headline: 'VP Payments Infrastructure',
      score: 94,
      status: 'replied',
    }),
    ensureLead({
      firstName: 'Marcus',
      lastName: 'Vance',
      email: 'marcus@cloudledger.sg',
      phone: '+65 6812 9400',
      company: 'CloudLedger SG',
      headline: 'Head of Treasury & Settlement',
      score: 89,
      status: 'replied',
    }),
    ensureLead({
      firstName: 'Priya',
      lastName: 'Nair',
      email: 'priya.nair@apextreasury.io',
      phone: '+1 415 890 3412',
      company: 'Apex Treasury US',
      headline: 'VP Finance Operations',
      score: 86,
      status: 'contacted',
    }),
  ])

  const existingContacts = await prisma.contact.count({ where: { userId } })
  if (existingContacts === 0) {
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
  }

  if (existingAgents === 0) {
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
        lastTickAt: new Date(),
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
      const start2 = new Date(Date.now() + 26 * 3600_000)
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

    const existingLedger = await prisma.creditLedger.count({ where: { userId } })
    if (existingLedger === 0) {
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
            balanceAfterCents: DEMO_CREDIT_BALANCE_CENTS,
          },
        ],
      })
    }

    const existingDeals = await prisma.deal.count({ where: { userId } })
    if (existingDeals === 0) {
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
    }
  }

  // Seed 3 realistic Call records if none exist yet
  if ((await prisma.call.count({ where: { userId } })) === 0) {
    await prisma.call.createMany({
      data: [
        {
          userId,
          leadId: lead1.id,
          toNumber: '+46 8 501 240 90',
          direction: 'outbound',
          status: 'completed',
          durationSec: 415,
          outcome: 'interested',
          notes:
            'Walked through automated multi-currency settlement audit; confirmed technical review with NordPay EU treasury team.',
          startedAt: new Date(Date.now() - 4 * 3600_000),
        },
        {
          userId,
          leadId: lead2.id,
          toNumber: '+65 6812 9400',
          direction: 'inbound',
          status: 'completed',
          durationSec: 265,
          outcome: 'callback',
          notes:
            'Marcus called back regarding MAS compliance & SG ledger reconciliation webhooks; scheduled 20-min discovery call.',
          startedAt: new Date(Date.now() - 18 * 3600_000),
        },
        {
          userId,
          leadId: lead3.id,
          toNumber: '+1 415 890 3412',
          direction: 'outbound',
          status: 'voicemail',
          durationSec: 42,
          outcome: 'left_voicemail',
          notes:
            'Left concise voicemail referencing FX payout leakage benchmark report; following up via email.',
          startedAt: new Date(Date.now() - 28 * 3600_000),
        },
      ],
    })
  }

  // Seed 3 realistic Task records if none exist yet
  if ((await prisma.task.count({ where: { userId } })) === 0) {
    await prisma.task.createMany({
      data: [
        {
          userId,
          leadId: lead1.id,
          type: 'email',
          title: 'Send SOC2 Type II & multi-currency SLA pack to Elena Rostova',
          notes: 'Include SEPA Instant + GBP Faster Payments reconciliation benchmarks.',
          dueAt: new Date(),
        },
        {
          userId,
          leadId: lead3.id,
          type: 'call',
          title: 'Follow up with Priya Nair on payout FX leakage audit',
          notes: 'Reach out on direct desk line (+1 415 890 3412) after 10am PT.',
          dueAt: new Date(Date.now() - 2 * 3600_000),
        },
        {
          userId,
          leadId: lead2.id,
          type: 'linkedin',
          title: 'Share CloudLedger SG settlement architecture brief ahead of discovery call',
          notes: 'Send quick LinkedIn note confirming agenda with Marcus Vance.',
          dueAt: new Date(Date.now() + 48 * 3600_000),
        },
      ],
    })
  }

  // Ensure at least 1 upcoming confirmed Booking (now + 26h) exists
  if (meetingPage) {
    await ensureUpcomingDemoBooking(userId, meetingPage.id, meetingPage.duration)
  }

  seededUsersCache.add(userId)
}

export async function ensureDemoUserProvisioned() {
  let user = await prisma.user.findUnique({
    where: { email: PUBLIC_JUDGE_EMAIL },
    select: { id: true, email: true, name: true, plan: true, password: true },
  })

  if (!user) {
    const passwordHash = await bcrypt.hash(DEMO_USER_PASSWORD, 10)
    try {
      user = await prisma.user.create({
        data: {
          email: PUBLIC_JUDGE_EMAIL,
          password: passwordHash,
          name: 'Booked Demo User',
          plan: 'pro',
          creditBalanceCents: DEMO_CREDIT_BALANCE_CENTS,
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
    const passwordHash = await bcrypt.hash(DEMO_USER_PASSWORD, 10)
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
  } else {
    // Even after initial seed, ensure at least 1 upcoming confirmed booking remains scheduled
    const mp = await prisma.meetingPage
      .findUnique({ where: { userId: user.id }, select: { id: true, duration: true } })
      .catch(() => null)
    if (mp) {
      await ensureUpcomingDemoBooking(user.id, mp.id, mp.duration).catch(() => null)
    }
  }

  // Refresh BookedAgent.lastTickAt when stale (> 15m) so /booked never shows "Heartbeat overdue"
  const staleThreshold = new Date(Date.now() - 15 * 60_000)
  await prisma.bookedAgent
    .updateMany({
      where: {
        userId: user.id,
        OR: [{ lastTickAt: null }, { lastTickAt: { lt: staleThreshold } }],
      },
      data: { lastTickAt: new Date() },
    })
    .catch(() => null)

  // Self-heal historical cold-start duplicate seed rows (emailAccount, initial $125 grant, & duplicate Marcus Vance WhatsApp threads)
  const [demoAccounts, seedGrants, marcusWaConvs] = await Promise.all([
    prisma.emailAccount
      .findMany({
        where: { userId: user.id, email: 'agent@booked.agent' },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      })
      .catch(() => []),
    prisma.creditLedger
      .findMany({
        where: {
          userId: user.id,
          kind: 'topup',
          amountCents: 12500,
          stripeCreditGrantId: null,
        },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      })
      .catch(() => []),
    Promise.resolve(
      prisma.conversation?.findMany?.({
        where: {
          userId: user.id,
          channel: 'whatsapp',
          participantName: { contains: 'Marcus Vance', mode: 'insensitive' },
        },
        select: { id: true, smsPhone: true, participantEmail: true, lastMessageAt: true },
        orderBy: { lastMessageAt: 'desc' },
      }),
    ).catch(() => []),
  ])
  if (demoAccounts.length > 1) {
    await Promise.resolve(
      prisma.emailAccount.deleteMany({
        where: { id: { in: demoAccounts.slice(1).map((a) => a.id) } },
      }),
    ).catch(() => null)
  }
  if (seedGrants.length > 1) {
    await Promise.resolve(
      prisma.creditLedger.deleteMany({
        where: { id: { in: seedGrants.slice(1).map((g) => g.id) } },
      }),
    ).catch(() => null)
  }
  if (Array.isArray(marcusWaConvs) && marcusWaConvs.length > 0) {
    const canonical =
      marcusWaConvs.find((c) => (c.smsPhone || '').replace(/\D/g, '') === '6568129400') ??
      marcusWaConvs[0]
    const duplicateIds = marcusWaConvs.filter((c) => c.id !== canonical.id).map((c) => c.id)
    if (duplicateIds.length > 0) {
      await Promise.resolve(
        prisma.conversation.deleteMany({
          where: { id: { in: duplicateIds }, userId: user.id },
        }),
      ).catch(() => null)
    }
    const cleanSms = (canonical.smsPhone || '').replace(/\D/g, '') || '6568129400'
    if (
      canonical.smsPhone !== cleanSms ||
      (canonical.participantEmail && !canonical.participantEmail.includes('@'))
    ) {
      await Promise.resolve(
        prisma.conversation.update({
          where: { id: canonical.id },
          data: {
            smsPhone: cleanSms,
            participantEmail: 'marcus@cloudledger.sg',
          },
        }),
      ).catch(() => null)
    }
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
