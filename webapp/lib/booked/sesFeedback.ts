import * as Sentry from '@sentry/nextjs'
import { prisma } from '../prisma'

/**
 * Handles SES Bounce notifications for Booked 1-to-1 outreach messages:
 * marks matching EmailMessage rows bounced and closes active AgentRuns on permanent bounces.
 */
export async function handleBookedSesBounce(opts: {
  recipientEmail: string
  isPermanent: boolean
}): Promise<void> {
  const email = opts.recipientEmail.trim().toLowerCase()
  if (!email) return

  await prisma.emailMessage.updateMany({
    where: {
      to: { equals: email, mode: 'insensitive' },
      status: 'sent',
    },
    data: { status: 'bounced' },
  })

  if (!opts.isPermanent) return

  const activeRuns = await prisma.agentRun.findMany({
    where: {
      status: { in: ['active', 'paused'] },
      lead: { email: { equals: email, mode: 'insensitive' } },
    },
    select: { id: true, currentStep: true },
  })

  for (const run of activeRuns) {
    await prisma.$transaction([
      prisma.agentRun.update({
        where: { id: run.id },
        data: {
          status: 'completed',
          currentStep: 'closed',
          nextActionAt: null,
          error: 'Permanent SES bounce',
        },
      }),
      prisma.agentEvent.create({
        data: {
          agentRunId: run.id,
          type: 'ses_permanent_bounce',
          payload: {
            fromStep: run.currentStep,
            toStep: 'closed',
            note: `Permanent bounce reported by AWS SES for ${email}`,
          },
        },
      }),
    ])
  }
}

/**
 * Handles SES Spam Complaint notifications (Phase 5.2 deliverability circuit breaker):
 * closes matching AgentRuns and immediately pauses any running BookedAgent for affected senders
 * so domain reputation is protected before complaint rate approaches 0.1%.
 */
export async function handleBookedSesComplaint(opts: {
  recipientEmail: string
}): Promise<void> {
  const email = opts.recipientEmail.trim().toLowerCase()
  if (!email) return

  const matchedMessages = await prisma.emailMessage.findMany({
    where: {
      to: { equals: email, mode: 'insensitive' },
    },
    select: { id: true, userId: true, agentRunId: true },
  })

  const affectedUserIds = new Set<string>()
  for (const m of matchedMessages) {
    affectedUserIds.add(m.userId)
  }

  const matchingRuns = await prisma.agentRun.findMany({
    where: {
      lead: { email: { equals: email, mode: 'insensitive' } },
    },
    select: { id: true, currentStep: true, agent: { select: { userId: true } } },
  })

  for (const r of matchingRuns) {
    affectedUserIds.add(r.agent.userId)
    await prisma.$transaction([
      prisma.agentRun.update({
        where: { id: r.id },
        data: {
          status: 'completed',
          currentStep: 'closed',
          nextActionAt: null,
          error: 'SES spam complaint received',
        },
      }),
      prisma.agentEvent.create({
        data: {
          agentRunId: r.id,
          type: 'ses_complaint',
          payload: {
            fromStep: r.currentStep,
            toStep: 'closed',
            note: `Recipient ${email} reported spam via AWS SES feedback loop`,
          },
        },
      }),
    ])
  }

  if (affectedUserIds.size > 0) {
    const userIds = Array.from(affectedUserIds)
    const paused = await prisma.bookedAgent.updateMany({
      where: {
        userId: { in: userIds },
        status: 'running',
      },
      data: {
        status: 'paused',
        pausedReason: `Auto-paused: SES spam complaint received from ${email}. Review copy & domain health before resuming.`,
      },
    })

    if (paused.count > 0) {
      Sentry.captureMessage(
        `[booked] Auto-paused ${paused.count} BookedAgent(s) after SES complaint (${email})`,
        'warning',
      )
    }
  }
}
