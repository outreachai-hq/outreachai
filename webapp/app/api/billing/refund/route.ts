import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { refundOutcome } from '@/lib/billing'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const outcomeId = typeof body?.outcomeId === 'string' ? body.outcomeId.trim() : ''
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : undefined

  if (!outcomeId) {
    return NextResponse.json({ error: 'outcomeId is required' }, { status: 400 })
  }

  const outcome = await prisma.outcome.findFirst({
    where: { id: outcomeId, userId: session.user.id },
    select: { id: true, createdAt: true, status: true },
  })
  if (!outcome) {
    return NextResponse.json({ error: 'Outcome not found' }, { status: 404 })
  }
  if (outcome.status === 'refunded') {
    return NextResponse.json({ error: 'Outcome has already been refunded' }, { status: 409 })
  }

  const isAdmin = Boolean((session.user as { isAdmin?: boolean }).isAdmin)
  if (!isAdmin && Date.now() - outcome.createdAt.getTime() > SEVEN_DAYS_MS) {
    return NextResponse.json(
      { error: 'Dispute window expired (outcomes can be disputed within 7 days).' },
      { status: 422 },
    )
  }

  const result = await refundOutcome({
    userId: session.user.id,
    outcomeId,
    reason,
  })

  if (!result.ok) {
    return NextResponse.json(
      { error: 'Outcome not found or already refunded' },
      { status: 409 },
    )
  }

  return NextResponse.json(result)
}
