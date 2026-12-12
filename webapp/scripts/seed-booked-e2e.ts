/**
 * Idempotent seed helper for Playwright `/booked` E2E test on local Postgres.
 */
import bcrypt from 'bcryptjs'
import { prisma } from '../lib/prisma'

async function main() {
  const email = process.env.TEST_USER_EMAIL || 'e2e@example.com'
  const password = process.env.TEST_USER_PASSWORD || 'TestPassword123!'
  const hash = await bcrypt.hash(password, 10)

  const user = await prisma.user.upsert({
    where: { email },
    update: { password: hash, name: 'E2E Test User', bookedEnabled: true, creditBalanceCents: 5000 },
    create: {
      email,
      password: hash,
      name: 'E2E Test User',
      plan: 'free',
      bookedEnabled: true,
      creditBalanceCents: 5000,
    },
  })

  // Clean previous Booked E2E rows for deterministic reruns
  await prisma.outcome.deleteMany({ where: { userId: user.id } })
  await prisma.creditLedger.deleteMany({ where: { userId: user.id } })
  await prisma.agentRun.deleteMany({ where: { agent: { userId: user.id } } })
  await prisma.bookedAgent.deleteMany({ where: { userId: user.id } })

  await prisma.creditLedger.create({
    data: {
      userId: user.id,
      amountCents: 5000,
      balanceAfterCents: 5000,
      kind: 'topup',
      description: 'e2e_seed_balance',
    },
  })

  let emailAcct = await prisma.emailAccount.findFirst({ where: { userId: user.id } })
  if (!emailAcct) {
    emailAcct = await prisma.emailAccount.create({
      data: {
        userId: user.id,
        provider: 'smtp',
        name: 'E2E Sender',
        email: 'founder@e2e-booked.example',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpUser: 'founder@e2e-booked.example',
        smtpPass: 'dummy-encrypted',
        imapHost: 'imap.example.com',
        imapPort: 993,
      },
    })
  }

  let meetingPage = await prisma.meetingPage.findFirst({ where: { userId: user.id, active: true } })
  if (!meetingPage) {
    meetingPage = await prisma.meetingPage.create({
      data: {
        userId: user.id,
        slug: `e2e-intro-${user.id.slice(-5)}`,
        title: '15-min E2E Discovery',
        duration: 15,
        timezone: 'Asia/Kolkata',
        weeklyHours: { mon: [[9, 17]], tue: [[9, 17]], wed: [[9, 17]], thu: [[9, 17]], fri: [[9, 17]] },
        active: true,
      },
    })
  }

  const list = await prisma.leadList.upsert({
    where: { id: `e2e_booked_list_${user.id}` },
    update: {},
    create: {
      id: `e2e_booked_list_${user.id}`,
      userId: user.id,
      name: 'Booked E2E Prospects',
    },
  })

  const lead = await prisma.lead.upsert({
    where: { id: `e2e_booked_lead_${user.id}` },
    update: {},
    create: {
      id: `e2e_booked_lead_${user.id}`,
      leadListId: list.id,
      firstName: 'Rahul',
      lastName: 'Mehta',
      email: 'rahul.e2e@phonepe.example',
      company: 'PhonePe',
      headline: 'VP Payments Engineering',
      score: 86,
      status: 'replied',
    },
  })

  // Create pre-seeded agent? Leave absent or recreate when called with `--with-agent`
  const agent = await prisma.bookedAgent.create({
    data: {
      userId: user.id,
      name: 'E2E Sales Agent',
      targetRole: 'CTO',
      targetRegion: 'India',
      targetKeywords: ['SaaS', 'fintech'],
      emailAccountId: emailAcct.id,
      meetingPageId: meetingPage.id,
      mode: 'approve',
      minScore: 55,
      dailyNewLeads: 20,
      offerBrief: 'Automated payment webhook reconciliation built for fintech engineering teams.',
      companyAddress: '91 Springboard, Bengaluru 560001',
      timezone: 'Asia/Kolkata',
      status: 'paused',
      repliesReceived: 1,
    },
  })

  const run = await prisma.agentRun.create({
    data: {
      agentId: agent.id,
      leadId: lead.id,
      status: 'active',
      currentStep: 'waiting_reply',
      emailSubject: 'Settlement QA at PhonePe',
      emailBody: 'Hi Rahul, noticed PhonePe scales payouts.',
      nextActionAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  })

  await prisma.agentEvent.create({
    data: {
      agentRunId: run.id,
      type: 'email_sent',
      payload: { subject: 'Settlement QA at PhonePe' },
    },
  })

  await prisma.outcome.create({
    data: {
      userId: user.id,
      agentRunId: run.id,
      type: 'positive_reply',
      amount: 2.0,
      amountCents: 200,
      status: 'charged',
    },
  })

  console.log(`SEEDED_E2E ok user=${user.email} agent=${agent.id} run=${run.id}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
