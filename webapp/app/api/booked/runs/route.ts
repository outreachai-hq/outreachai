import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const agent = await prisma.bookedAgent.findFirst({
    where: { userId: session.user.id },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  })
  if (!agent) {
    return NextResponse.json({ runs: [], total: 0 })
  }

  const stepFilter = req.nextUrl.searchParams.get('step') ?? 'all'
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 50)))

  const where: Prisma.AgentRunWhereInput = { agentId: agent.id }
  if (stepFilter === 'needs_review') {
    where.status = 'paused'
    where.replyClass = { in: ['interested', 'other'] }
  } else if (stepFilter === 'failed') {
    where.status = 'failed'
  } else if (stepFilter !== 'all') {
    where.currentStep = stepFilter
  }

  const [runs, total] = await Promise.all([
    prisma.agentRun.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        lead: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            company: true,
            headline: true,
            linkedinUrl: true,
            score: true,
          },
        },
        outcomes: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            type: true,
            amountCents: true,
            status: true,
            stripeSyncedAt: true,
            createdAt: true,
          },
        },
        _count: {
          select: { events: true },
        },
      },
    }),
    prisma.agentRun.count({ where }),
  ])

  return NextResponse.json({ runs, total })
}
