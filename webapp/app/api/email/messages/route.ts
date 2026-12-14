import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [messages, byStatus] = await Promise.all([
    prisma.emailMessage.findMany({
      where: { userId },
      orderBy: { sentAt: 'desc' },
      select: {
        id: true, to: true, subject: true, status: true, sentAt: true, openedAt: true, repliedAt: true,
        agentRunId: true,
      },
      take: 100,
    }),
    // Totals over ALL messages — the list above is only the latest 100.
    prisma.emailMessage.groupBy({ by: ['status'], where: { userId }, _count: { _all: true } }),
  ])
  const count = (s: string) => byStatus.find((g) => g.status === s)?._count._all ?? 0
  const stats = {
    sent: byStatus.reduce((n, g) => n + g._count._all, 0),
    opened: count('opened') + count('replied'),
    replied: count('replied'),
    bounced: count('bounced'),
  }
  return NextResponse.json({
    messages: messages.map(({ agentRunId, ...m }) => ({ ...m, source: agentRunId ? 'booked' : 'other' })),
    stats,
  })
}
