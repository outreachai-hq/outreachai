import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { sendBookingEmails } from '@/lib/email/bookingEmails'
import { runWorkflowsForEvent } from '@/lib/workflowEngine'
import { verifyBookingRunToken } from '@/lib/booked/tokens'
import { applyTransition } from '@/lib/booked/runner'
import { checkBookingRateLimit } from '@/lib/booked/bookingRateLimit'

async function ensureMeetingBookedDeal(opts: {
  userId: string
  existingDealId?: string | null
  guestName: string
  guestEmail: string
  companyName?: string | null
}): Promise<string> {
  let pipeline = await prisma.pipeline.findFirst({
    where: { userId: opts.userId, isDefault: true },
    include: { stages: { orderBy: { position: 'asc' } } },
  })
  if (!pipeline) {
    pipeline = await prisma.pipeline.findFirst({
      where: { userId: opts.userId },
      include: { stages: { orderBy: { position: 'asc' } } },
    })
  }
  if (!pipeline) {
    pipeline = await prisma.pipeline.create({
      data: {
        userId: opts.userId,
        name: 'Sales Pipeline',
        isDefault: true,
        stages: {
          create: [
            { name: 'Lead', position: 0, probability: 10, type: 'open', color: '#94a3b8' },
            { name: 'Qualified', position: 1, probability: 30, type: 'open', color: '#60a5fa' },
            { name: 'Meeting booked', position: 2, probability: 50, type: 'open', color: '#8b5cf6' },
            { name: 'Meeting held', position: 3, probability: 70, type: 'open', color: '#f59e0b' },
            { name: 'Won', position: 4, probability: 100, type: 'won', color: '#10b981' },
            { name: 'Lost', position: 5, probability: 0, type: 'lost', color: '#f87171' },
          ],
        },
      },
      include: { stages: { orderBy: { position: 'asc' } } },
    })
  }

  // Ensure "Meeting booked" and "Meeting held" stages exist on existing pipelines too
  let bookedStage = pipeline.stages.find((s) => /meeting\s*booked/i.test(s.name))
  const heldStage = pipeline.stages.find((s) => /meeting\s*held/i.test(s.name))
  if (!bookedStage || !heldStage) {
    const maxPos = pipeline.stages.reduce((m, s) => Math.max(m, s.position), 0)
    if (!bookedStage) {
      bookedStage = await prisma.pipelineStage.create({
        data: {
          pipelineId: pipeline.id,
          name: 'Meeting booked',
          position: maxPos + 1,
          probability: 50,
          type: 'open',
          color: '#8b5cf6',
        },
      })
    }
    if (!heldStage) {
      await prisma.pipelineStage.create({
        data: {
          pipelineId: pipeline.id,
          name: 'Meeting held',
          position: maxPos + 2,
          probability: 70,
          type: 'open',
          color: '#f59e0b',
        },
      })
    }
  }

  if (opts.existingDealId) {
    const existing = await prisma.deal.findFirst({
      where: { id: opts.existingDealId, userId: opts.userId },
    })
    if (existing) {
      await prisma.deal.update({
        where: { id: existing.id },
        data: { stageId: bookedStage.id, probability: bookedStage.probability },
      })
      return existing.id
    }
  }

  const title = opts.companyName
    ? `${opts.companyName} — ${opts.guestName}`
    : `${opts.guestName} (${opts.guestEmail})`

  const deal = await prisma.deal.create({
    data: {
      userId: opts.userId,
      pipelineId: pipeline.id,
      stageId: bookedStage.id,
      title,
      probability: bookedStage.probability,
      status: 'open',
    },
  })
  return deal.id
}

// Public — no auth required.
// POST /api/meetings/[slug]/book
// Body: { startAt, guestName, guestEmail, notes?, runToken? }
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  if (!checkBookingRateLimit(ip)) {
    return NextResponse.json(
      { error: 'Too many booking attempts. Please wait a few minutes and try again.' },
      { status: 429 },
    )
  }

  const { slug } = await params

  const page = await prisma.meetingPage.findUnique({ where: { slug } })
  if (!page || !page.active) {
    return NextResponse.json({ error: 'Meeting page not found' }, { status: 404 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const { startAt: startAtStr, guestName, guestEmail, notes, runToken: bodyToken } = body as {
    startAt?: string
    guestName?: string
    guestEmail?: string
    notes?: string
    runToken?: string
  }

  if (!startAtStr || !guestName?.trim() || !guestEmail?.trim()) {
    return NextResponse.json({ error: 'startAt, guestName, and guestEmail are required' }, { status: 400 })
  }

  const startAt = new Date(startAtStr)
  if (isNaN(startAt.getTime())) {
    return NextResponse.json({ error: 'Invalid startAt date' }, { status: 400 })
  }

  const endAt = new Date(startAt.getTime() + page.duration * 60 * 1000)

  // Verify HMAC run token (`?r={token}` or `body.runToken`) — never accept raw AgentRun IDs
  const rawToken = bodyToken || (req.nextUrl ?? new URL(req.url)).searchParams.get('r')
  const candidateRunId = verifyBookingRunToken(rawToken)
  let verifiedRun: Awaited<ReturnType<typeof prisma.agentRun.findFirst>> & {
    lead?: { company: string | null; email: string | null }
  } | null = null

  if (candidateRunId) {
    const found = await prisma.agentRun.findFirst({
      where: {
        id: candidateRunId,
        agent: { userId: page.userId },
      },
      include: {
        lead: { select: { company: true, email: true } },
      },
    })
    if (found && !found.bookingId) {
      verifiedRun = found
    }
  }

  // Atomic overlap check + insert inside transaction (backed by partial unique index on confirmed slots)
  let booking: Awaited<ReturnType<typeof prisma.booking.create>>
  try {
    const created = await prisma.$transaction(async (tx) => {
      const overlap = await tx.booking.findFirst({
        where: {
          meetingPageId: page.id,
          status: 'confirmed',
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
        select: { id: true },
      })
      if (overlap) return null

      return tx.booking.create({
        data: {
          meetingPageId: page.id,
          guestName: guestName.trim(),
          guestEmail: guestEmail.trim().toLowerCase(),
          startAt,
          endAt,
          notes: notes?.trim() ?? null,
          status: 'confirmed',
          ...(verifiedRun ? { agentRunId: verifiedRun.id } : {}),
        },
      })
    })

    if (!created) {
      return NextResponse.json({ error: 'This slot is no longer available' }, { status: 409 })
    }
    booking = created
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') {
      return NextResponse.json({ error: 'This slot is no longer available' }, { status: 409 })
    }
    throw err
  }

  // Link booking to Booked AgentRun + advance CRM Deal to "Meeting booked"
  if (verifiedRun) {
    try {
      const dealId = await ensureMeetingBookedDeal({
        userId: page.userId,
        existingDealId: verifiedRun.dealId,
        guestName: booking.guestName,
        guestEmail: booking.guestEmail,
        companyName: verifiedRun.lead?.company,
      })

      await applyTransition(
        verifiedRun,
        {
          type: 'MEETING_BOOKED',
          bookingId: booking.id,
          meetingTime: booking.startAt,
          endAt: booking.endAt,
          dealId,
        },
        { userId: page.userId, leadEmail: verifiedRun.lead?.email ?? booking.guestEmail },
      )
    } catch (err) {
      console.error('[meetings/book] Failed linking booking to AgentRun:', err)
    }
  }

  // Send calendar invite emails to both guest and host (fire-and-forget)
  const owner = await prisma.user.findUnique({
    where: { id: page.userId },
    select: { email: true, name: true },
  })

  if (owner?.email) {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''
    const cancelUrl = `${appUrl}/api/meetings/cancel?token=${booking.cancelToken}`

    sendBookingEmails({
      booking: {
        id: booking.id,
        guestName: booking.guestName,
        guestEmail: booking.guestEmail,
        startAt: booking.startAt,
        endAt: booking.endAt,
        notes: booking.notes,
      },
      page: {
        title: page.title,
        duration: page.duration,
        timezone: page.timezone,
      },
      ownerName: owner.name ?? 'Your host',
      ownerEmail: owner.email,
      cancelUrl,
    }).catch(() => {})
  }

  runWorkflowsForEvent('booking.confirmed', page.userId, {
    bookingId: booking.id,
    guestEmail: booking.guestEmail,
    startAt: booking.startAt.toISOString(),
  }).catch(() => {})

  return NextResponse.json({
    booking: {
      id: booking.id,
      startAt: booking.startAt.toISOString(),
      endAt: booking.endAt.toISOString(),
      cancelToken: booking.cancelToken,
      guestName: booking.guestName,
    },
  })
}
