import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const step = req.nextUrl.searchParams.get('step')
  const q = req.nextUrl.searchParams.get('q')?.trim() || ''

  const runs = await prisma.agentRun.findMany({
    where: {
      agent: { userId },
      ...(step && step !== 'all' && { currentStep: step }),
      ...(q && {
        lead: {
          OR: [
            { firstName: { contains: q, mode: 'insensitive' } },
            { lastName: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { company: { contains: q, mode: 'insensitive' } },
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
          linkedinUrl: true,
          company: true,
          headline: true,
          score: true,
        },
      },
      _count: { select: { events: true } },
    },
  })

  return NextResponse.json({ runs })
}
