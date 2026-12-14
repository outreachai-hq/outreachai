import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import {
  applyContactEscrowToLead,
  getRunUnlockReason,
  getUnlockBuyoutPriceCents,
} from '@/lib/booked/contactEscrow'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const step = req.nextUrl.searchParams.get('step')
  const q = req.nextUrl.searchParams.get('q')?.trim() || ''

  const monthStart = new Date()
  monthStart.setUTCDate(1)
  monthStart.setUTCHours(0, 0, 0, 0)

  const [runs, monthlyUnlocks] = await Promise.all([
    prisma.agentRun.findMany({
      where: {
        agent: { userId },
        ...(step && step !== 'all' && { currentStep: step }),
        ...(q && {
          lead: {
            OR: [
              { firstName: { contains: q, mode: 'insensitive' } },
              { headline: { contains: q, mode: 'insensitive' } },
            ],
          },
        }),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        lead: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            linkedinUrl: true,
            company: true,
            headline: true,
            score: true,
          },
        },
        outcomes: {
          select: { type: true, status: true },
        },
        _count: { select: { events: true } },
      },
    }),
    prisma.outcome
      .count({
        where: {
          userId,
          type: 'contact_unlocked',
          status: 'charged',
          createdAt: { gte: monthStart },
        },
      })
      .catch(() => 0),
  ])

  const unlockPriceCents = getUnlockBuyoutPriceCents(monthlyUnlocks)

  const safeRuns = runs.map((run) => {
    const unlockReason = getRunUnlockReason(run)
    const unlocked = unlockReason !== null
    const { outcomes: _outcomes, ...rest } = run
    void _outcomes
    return {
      ...rest,
      contactEscrowed: !unlocked,
      unlockReason,
      unlockPriceCents,
      lead: applyContactEscrowToLead(run.lead, unlocked),
    }
  })

  return NextResponse.json({ runs: safeRuns })
}
