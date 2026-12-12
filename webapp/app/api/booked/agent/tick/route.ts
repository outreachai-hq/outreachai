import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { PRICE_CENTS, syncPendingMeterEvents } from '@/lib/billing'
import { isBookedEnabled, tickAgent } from '@/lib/booked/runner'

export const maxDuration = 60

export async function POST() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!isBookedEnabled()) {
    return NextResponse.json(
      { error: 'Booked Agent global kill switch is active (BOOKED_ENABLED=false).' },
      { status: 503 },
    )
  }

  const [user, agent] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { creditBalanceCents: true, bookedEnabled: true },
    }),
    prisma.bookedAgent.findFirst({
      where: { userId: session.user.id },
      orderBy: { createdAt: 'desc' },
    }),
  ])

  if (!agent) {
    return NextResponse.json({ error: 'Configure your Booked Agent first.' }, { status: 404 })
  }

  if (process.env.BOOKED_ALLOWLIST_ONLY === 'true' && !user?.bookedEnabled) {
    return NextResponse.json(
      { error: 'Booked Agent is currently limited to allowlisted accounts.' },
      { status: 403 },
    )
  }

  if ((user?.creditBalanceCents ?? 0) < PRICE_CENTS.lead_researched) {
    return NextResponse.json(
      { error: 'Insufficient credit balance. Top up credits before running the agent.' },
      { status: 402 },
    )
  }

  if (agent.status !== 'running') {
    await prisma.bookedAgent.update({
      where: { id: agent.id },
      data: { status: 'running', pausedReason: null },
    })
  }

  const tickResult = await tickAgent(agent.id, Date.now() + 45_000)
  const meterSync = await syncPendingMeterEvents({ limit: 25 })

  return NextResponse.json({ ok: true, ...tickResult, meterSync })
}
