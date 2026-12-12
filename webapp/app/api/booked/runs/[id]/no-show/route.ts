import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { refundOutcome } from '@/lib/billing'
import { applyTransition } from '@/lib/booked/runner'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

// POST /api/booked/runs/[id]/no-show
// Reports a booked meeting as a prospect no-show:
// - If still within the 48h verification window (not charged yet): cancels verification so $25 is never charged.
// - If already verified within the 7-day dispute window: refunds the $25 `meeting_verified` outcome automatically.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const reason =
    typeof body?.reason === 'string' && body.reason.trim()
      ? body.reason.trim()
      : 'Prospect reported as no-show'

  const run = await prisma.agentRun.findFirst({
    where: {
      id,
      agent: { userId: session.user.id },
    },
    include: {
      outcomes: {
        where: { type: 'meeting_verified', status: 'charged' },
      },
      lead: { select: { email: true } },
    },
  })

  if (!run) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }
  if (!run.bookingId) {
    return NextResponse.json({ error: 'No booking is attached to this run' }, { status: 400 })
  }

  const now = new Date()

  await prisma.booking.update({
    where: { id: run.bookingId },
    data: { noShowAt: now },
  }).catch(() => {})

  await prisma.agentRun.update({
    where: { id: run.id },
    data: { noShowReportedAt: now, meetingVerified: false },
  })

  const chargedMeetingOutcome = run.outcomes[0] ?? null
  let refundedCents = 0

  if (chargedMeetingOutcome) {
    if (Date.now() - chargedMeetingOutcome.createdAt.getTime() > SEVEN_DAYS_MS) {
      return NextResponse.json(
        { error: 'The 7-day dispute window for this verified meeting has expired.' },
        { status: 422 },
      )
    }
    const ref = await refundOutcome({
      userId: session.user.id,
      outcomeId: chargedMeetingOutcome.id,
      reason: `No-show dispute: ${reason}`,
    })
    if (ref.ok) {
      refundedCents = ref.refundCents
    }
  }

  await applyTransition(
    { ...run, meetingVerified: false },
    { type: 'MEETING_CANCELED_OR_DISPUTED', reason, now },
    { userId: session.user.id, leadEmail: run.lead?.email },
  )

  return NextResponse.json({
    ok: true,
    refundedCents,
    message:
      refundedCents > 0
        ? 'No-show recorded and $25.00 meeting credit refunded.'
        : 'No-show recorded — $25.00 meeting outcome will not be charged.',
  })
}
