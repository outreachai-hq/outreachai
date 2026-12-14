import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

function parseRangeCutoff(range: string | null): Date | null {
  if (!range) return null
  const DAY = 86_400_000
  if (range === '7d') return new Date(Date.now() - 7 * DAY)
  if (range === '30d') return new Date(Date.now() - 30 * DAY)
  if (range === '90d') return new Date(Date.now() - 90 * DAY)
  return null
}

export async function GET(req?: NextRequest | Request) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const userId = session.user!.id
  const rangeParam = req?.url ? new URL(req.url, 'http://localhost').searchParams.get('range') : null
  const since = parseRangeCutoff(rangeParam)

  const now = new Date()
  const todayEnd = new Date(now)
  todayEnd.setHours(23, 59, 59, 999)

  const [leadLists, campaigns, contacts, sequences, emailMessages, conversations, hotLeadsCount, tasksDueToday] = await Promise.all([
    prisma.leadList.findMany({
      where: { userId },
      include: {
        leads: {
          where: since ? { createdAt: { gte: since } } : undefined,
          select: { id: true },
        },
      },
    }),
    prisma.campaign.findMany({ where: { userId }, select: { id: true, status: true } }),
    prisma.contact.findMany({
      where: { userId, ...(since ? { sentAt: { gte: since } } : {}) },
      select: { id: true, status: true },
    }),
    prisma.sequence.count({ where: { userId } }),
    prisma.emailMessage.findMany({
      where: { userId, ...(since ? { sentAt: { gte: since } } : {}) },
      select: { status: true, openedAt: true },
    }),
    prisma.conversation.findMany({
      where: {
        userId,
        ...(since ? { OR: [{ lastMessageAt: { gte: since } }, { createdAt: { gte: since } }] } : {}),
      },
      select: { lastSenderIsMe: true },
    }),
    prisma.lead.count({
      where: {
        leadList: { userId },
        OR: [
          { score: { gt: 0 } },
          { status: 'replied' },
        ],
      },
    }),
    prisma.task.count({
      where: {
        userId,
        completedAt: null,
        dueAt: { lte: todayEnd },
      },
    }),
  ])

  const totalLeads           = leadLists.reduce((sum, list) => sum + list.leads.length, 0)
  const activeCampaigns      = campaigns.filter((c) => c.status === 'active').length
  const totalContacts        = contacts.length
  const contactReplies       = contacts.filter((c) => c.status === 'replied').length
  const emailsSent           = emailMessages.length
  const emailOpened          = emailMessages.filter((m) => m.openedAt != null || m.status === 'opened' || m.status === 'replied').length
  const emailReplied         = emailMessages.filter((m) => m.status === 'replied').length
  const conversationsTotal   = conversations.length
  const conversationsReplied = conversations.filter((c) => !c.lastSenderIsMe).length
  const totalOutreach        = totalContacts + emailsSent
  const totalReplies         = contactReplies + emailReplied > 0 ? contactReplies + emailReplied : conversationsReplied
  const replyRate            = totalOutreach > 0
    ? Number(((Math.min(totalReplies, totalOutreach) / totalOutreach) * 100).toFixed(1))
    : 0

  // 7-day daily sparkline data
  const sevenDaysAgo = new Date(Date.now() - 7 * 86_400_000)
  const recentActivities = await prisma.leadActivity.findMany({
    where: { userId, occurredAt: { gte: sevenDaysAgo } },
    select: { type: true, occurredAt: true },
  })

  // Build daily buckets [day-6, day-5, ..., today]
  const dailyBuckets = Array.from({ length: 7 }, (_, i) => {
    const d = new Date()
    d.setDate(d.getDate() - (6 - i))
    const dateStr = d.toISOString().slice(0, 10)
    const dayActivities = recentActivities.filter((a) => a.occurredAt.toISOString().slice(0, 10) === dateStr)
    return {
      date: dateStr,
      emailsSent: dayActivities.filter((a) => a.type === 'email.sent').length,
      replies: dayActivities.filter((a) => a.type === 'email.replied' || a.type === 'linkedin.message_received').length,
    }
  })

  const sparklineEmailsSent = dailyBuckets.map((b) => b.emailsSent)
  const sparklineReplies = dailyBuckets.map((b) => b.replies)

  return NextResponse.json({
    range: rangeParam ?? 'all',
    totalLeads,
    activeCampaigns,
    totalContacts,
    totalReplies,
    replyRate,
    totalSequences: sequences,
    emailsSent,
    emailOpened,
    emailReplied,
    inboxThreads: conversationsTotal,
    inboxReplied: conversationsReplied,
    hotLeadsCount,
    tasksDueToday,
    sparklineEmailsSent,
    sparklineReplies,
  })
}
