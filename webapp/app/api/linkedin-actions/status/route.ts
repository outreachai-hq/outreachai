import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// GET /api/linkedin-actions/status?ids=id1,id2,...
// Polled by the web dashboard to display live 1-Click Autopilot delivery progress.
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rawIds = (req.nextUrl ?? new URL(req.url)).searchParams.get('ids') ?? ''
  const ids = rawIds
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 200)

  if (ids.length === 0) {
    return NextResponse.json({ total: 0, sent: 0, pending: 0, failed: 0, items: [] })
  }

  const actions = await prisma.linkedInAction.findMany({
    where: {
      userId: session.user.id,
      id: { in: ids },
    },
    select: {
      id: true,
      profileId: true,
      status: true,
      error: true,
      doneAt: true,
    },
  })

  const sent = actions.filter((a) => a.status === 'done').length
  const failed = actions.filter((a) => a.status === 'failed').length
  const pending = actions.length - sent - failed

  return NextResponse.json({
    total: actions.length,
    sent,
    pending,
    failed,
    items: actions,
  })
}
