import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import { refundOutcome } from '@/lib/billing'
import { applyTransition } from '@/lib/booked/runner'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 300)
      : 'Prospect no-show reported by host'

  const run = await prisma.agentRun.findUnique({
    where: { id },
    include: {
      agent: { select: { id: true, userId: true } },
      lead: { select: { email: true } },
    },
  })

  if (!run || run.agent.userId !== userId) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  if (run.bookingId) {
    await prisma.booking
      .updateMany({
        where: { id: run.bookingId, status: 'confirmed' },
        data: { status: 'cancelled' },
      })
      .catch(() => {})
  }

  if (run.meetingVerified) {
    const outcome = await prisma.outcome.findUnique({
      where: { agentRunId_type: { agentRunId: run.id, type: 'meeting_verified' } },
      select: { id: true, status: true },
    })
    if (outcome && outcome.status === 'charged') {
      const refunded = await refundOutcome({ outcomeId: outcome.id, userId, reason })
      if (!refunded.ok) {
        return NextResponse.json({ error: refunded.reason }, { status: 400 })
      }
      await applyTransition(
        run,
        { type: 'MEETING_CANCELED_OR_DISPUTED', reason, now: new Date() },
        { userId, leadEmail: run.lead.email },
      )
      return NextResponse.json({ ok: true, refunded: true, centsRefunded: refunded.refundCents })
    }
  }

  if (run.currentStep === 'meeting_proposed' || run.bookingId) {
    await applyTransition(
      run,
      { type: 'MEETING_CANCELED_OR_DISPUTED', reason, now: new Date() },
      { userId, leadEmail: run.lead.email },
    )
    return NextResponse.json({ ok: true, refunded: false })
  }

  return NextResponse.json(
    { error: 'This run does not have a pending or verified meeting to dispute' },
    { status: 400 },
  )
}
