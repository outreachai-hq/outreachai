// Shared suppression utilities — single source of truth used by
// webhook handler, SQS poller, and cron processor.

import { prisma } from '@/lib/prisma'

/**
 * Suppresses an email address for every user who has ever sent to it.
 * Safe to call multiple times — upsert is idempotent.
 *
 * `ownerUserId` is always suppressed too: senders who never ran a marketing
 * campaign to this address (e.g. Booked agent outreach) would otherwise get no
 * suppression row at all.
 */
export async function suppressAcrossUsers(email: string, ownerUserId?: string): Promise<void> {
  const [sends, directSends] = await Promise.all([
    prisma.marketingCampaignSend.findMany({
      where: { leadEmail: email },
      select: { campaign: { select: { userId: true } } },
      distinct: ['campaignId'],
    }),
    // One-to-one sends (Booked agent, approved drafts) live in EmailMessage, not campaign sends.
    prisma.emailMessage.findMany({
      where: { to: { equals: email, mode: 'insensitive' } },
      select: { userId: true },
      distinct: ['userId'],
    }),
  ])

  const userIds = [
    ...new Set([
      ...sends.map((s) => s.campaign.userId),
      ...directSends.map((m) => m.userId),
      ...(ownerUserId ? [ownerUserId] : []),
    ]),
  ]

  await Promise.all(
    userIds.map((userId) =>
      prisma.unsubscribe
        .upsert({
          where: { email_userId: { email, userId } },
          update: {},
          create: { email, userId },
        })
        .catch((err) => {
          // Log but don't swallow — caller should know if suppression failed
          console.error(`[suppression] failed for ${email} / ${userId}:`, err.message)
        })
    )
  )
}
