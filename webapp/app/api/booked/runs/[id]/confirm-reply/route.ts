import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { PRICE_CENTS, chargeOutcome } from '@/lib/billing'
import { executeAgentRun } from '@/lib/booked/runner'

// POST /api/booked/runs/[id]/confirm-reply
// Confirms a low-confidence positive reply from the review queue:
// 1. Atomically charges $2.00 (`positive_reply`)
// 2. Transitions AgentRun to active `booking`
// 3. Immediately runs `executeAgentRun` to draft/send the booking link
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params

  const run = await prisma.agentRun.findFirst({
    where: {
      id,
      agent: { userId: session.user.id },
    },
    include: { agent: { select: { id: true, userId: true } } },
  })
  if (!run) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  const charge = await chargeOutcome(session.user.id, run.id, 'positive_reply')
  if (!charge.ok) {
    return NextResponse.json(
      { error: 'Insufficient credits ($2.00 required to confirm positive reply).' },
      { status: 402 },
    )
  }

  if (!('duplicate' in charge)) {
    await prisma.bookedAgent.update({
      where: { id: run.agentId },
      data: {
        repliesReceived: { increment: 1 },
        totalSpent: { increment: PRICE_CENTS.positive_reply / 100 },
      },
    })
  }

  await prisma.agentRun.update({
    where: { id: run.id },
    data: {
      status: 'active',
      currentStep: 'booking',
      replyClass: 'interested',
      nextActionAt: new Date(),
      error: null,
    },
  })

  await prisma.agentEvent.create({
    data: {
      agentRunId: run.id,
      type: 'positive_reply_confirmed_by_user',
      payload: { charged: !('duplicate' in charge) },
    },
  })

  await executeAgentRun(run.id)

  return NextResponse.json({ ok: true })
}
