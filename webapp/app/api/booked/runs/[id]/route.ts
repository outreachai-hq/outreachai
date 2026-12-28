import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import { applyTransition } from '@/lib/booked/runner'
import {
  applyContactEscrowToLead,
  getRunUnlockReason,
  getUnlockBuyoutPriceCents,
  maskEmail,
} from '@/lib/booked/contactEscrow'

const NON_RESUMABLE_STEPS = new Set(['failed', 'closed', 'completed'])

/**
 * The step a failed run should resume from. Uses the step recorded on the
 * `run_failed` event; for older runs without it, infers from what the run has
 * already done so a retry never re-sends the first cold email to someone who
 * already replied, and never sends an empty draft.
 */
async function resolveFailedStep(run: {
  id: string
  emailBody: string | null
  lastMessageId: string | null
}): Promise<string> {
  const failedEvent = await prisma.agentEvent.findFirst({
    where: { agentRunId: run.id, type: 'run_failed' },
    orderBy: { createdAt: 'desc' },
    select: { payload: true },
  })
  const recorded = (failedEvent?.payload as { failedStep?: unknown } | null)?.failedStep
  if (typeof recorded === 'string' && !NON_RESUMABLE_STEPS.has(recorded)) return recorded
  if (!run.emailBody) return 'draft'
  return run.lastMessageId ? 'waiting_reply' : 'send'
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const run = await prisma.agentRun.findUnique({
    where: { id },
    include: {
      agent: { select: { id: true, userId: true, name: true } },
      lead: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          company: true,
          headline: true,
          score: true,
          linkedinUrl: true,
        },
      },
      events: { orderBy: { createdAt: 'asc' } },
      outcomes: { orderBy: { createdAt: 'asc' } },
    },
  })

  if (!run || run.agent.userId !== userId) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  const [messages, booking] = await Promise.all([
    prisma.emailMessage.findMany({
      where: { userId, agentRunId: run.id },
      orderBy: { sentAt: 'asc' },
      select: { id: true, to: true, subject: true, status: true, sentAt: true, repliedAt: true, messageId: true },
    }),
    run.bookingId
      ? prisma.booking.findUnique({
          where: { id: run.bookingId },
          select: { id: true, guestName: true, guestEmail: true, startAt: true, endAt: true, status: true },
        })
      : Promise.resolve(null),
  ])

  const unlockReason = getRunUnlockReason(run)
  // PAYMENTS OFF: contacts are never locked
  // const unlocked = unlockReason !== null
  const unlocked = true
  const safeRun = {
    ...run,
    contactEscrowed: !unlocked,
    unlockReason,
    unlockPriceCents: getUnlockBuyoutPriceCents(0),
    lead: applyContactEscrowToLead(run.lead, unlocked),
  }
  const safeMessages = unlocked
    ? messages
    : messages.map((m) => ({ ...m, to: maskEmail(m.to) || '••••@••••.com' }))

  return NextResponse.json({ run: safeRun, messages: safeMessages, booking })
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const action = body.action === 'retry' || body.action === 'close' ? body.action : null
  if (!action) {
    return NextResponse.json({ error: 'Action must be retry or close' }, { status: 400 })
  }

  const run = await prisma.agentRun.findUnique({
    where: { id },
    include: {
      agent: { select: { userId: true } },
      lead: { select: { email: true } },
    },
  })
  if (!run || run.agent.userId !== userId) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  const now = new Date()
  if (action === 'retry') {
    if (run.status !== 'failed' && run.status !== 'paused') {
      return NextResponse.json(
        { error: 'Only failed or paused runs can be retried' },
        { status: 400 },
      )
    }
    const resetStep = run.currentStep === 'failed' ? await resolveFailedStep(run) : run.currentStep
    await prisma.agentRun.update({
      where: { id: run.id },
      data: {
        status: 'active',
        currentStep: resetStep,
        attempts: 0,
        nextActionAt: now,
        lockedUntil: null,
        error: null,
      },
    })
    await prisma.agentEvent.create({
      data: { agentRunId: run.id, type: 'manual_retry', payload: { resetStep } },
    })
    return NextResponse.json({ ok: true })
  }

  if (run.status === 'completed') {
    return NextResponse.json({ error: 'This run is already finished' }, { status: 400 })
  }

  await applyTransition(
    run,
    { type: 'RESEARCH_SKIPPED', reason: 'Closed manually by user', now },
    { userId, leadEmail: run.lead.email },
  )
  return NextResponse.json({ ok: true })
}
