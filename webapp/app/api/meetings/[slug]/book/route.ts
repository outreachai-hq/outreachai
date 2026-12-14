import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { checkRateLimit, getClientIp } from '@/lib/rateLimit'
import { sendBookingEmails } from '@/lib/email/bookingEmails'
import { runWorkflowsForEvent } from '@/lib/workflowEngine'
import { verifyBookingRunToken } from '@/lib/booked/tokens'
import { upsertBookedDeal } from '@/lib/booked/meetings'
import { applyTransition } from '@/lib/booked/runner'
import { isSlotOffered } from '@/lib/meetingSlots'

const DEMO_SLUGS = new Set(['booked-demo', 'demo'])

function formatBookingWhenInTz(date: Date, timezone: string | null | undefined): string {
  const fmtOpts: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }
  try {
    return new Intl.DateTimeFormat('en-US', {
      ...fmtOpts,
      timeZone: timezone || 'UTC',
    }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      ...fmtOpts,
      timeZone: 'UTC',
    }).format(date)
  }
}

// Public — no auth required.
// POST /api/meetings/[slug]/book
// Body: { startAt, guestName, guestEmail, notes? }
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const ip = getClientIp(req.headers)
  const rl = checkRateLimit(`book:${ip}`, 10, 5 * 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many booking attempts. Please wait a few minutes.' },
      { status: 429 },
    )
  }

  const { slug } = await params

  let page = await prisma.meetingPage.findUnique({ where: { slug } })
  if ((!page || !page.active) && DEMO_SLUGS.has(slug)) {
    const { ensureDemoUserProvisioned } = await import('@/lib/judgeSandbox')
    const demoUser = await ensureDemoUserProvisioned().catch(() => null)
    if (demoUser) {
      page = await prisma.meetingPage.findUnique({ where: { userId: demoUser.id } })
    }
  }
  if (!page || !page.active) {
    return NextResponse.json({ error: 'Meeting page not found' }, { status: 404 })
  }

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { startAt: startAtStr, guestName, guestEmail, guestPhone: rawGuestPhone, notes, r: bodyRunToken } = body
  const runToken =
    (typeof bodyRunToken === 'string' && bodyRunToken.trim()) ||
    req.nextUrl.searchParams.get('r') ||
    null

  if (!startAtStr || !guestName?.trim() || !guestEmail?.trim()) {
    return NextResponse.json({ error: 'startAt, guestName, and guestEmail are required' }, { status: 400 })
  }

  const normalizedGuestEmail = guestEmail.trim().toLowerCase()
  const startAt = new Date(startAtStr)
  if (isNaN(startAt.getTime())) {
    return NextResponse.json({ error: 'Invalid startAt date' }, { status: 400 })
  }

  // Only accept times the page actually offers. Without this a past slot could be
  // booked, which would make the Booked agent auto-verify (and bill) a meeting
  // that never happened.
  if (!isSlotOffered(page, startAt)) {
    return NextResponse.json(
      { error: 'That time is not available. Please pick another slot.' },
      { status: 400 },
    )
  }

  const endAt = new Date(startAt.getTime() + page.duration * 60 * 1000)

  // Resolve linked Booked AgentRun cleanly via signed `?r=` token (or matching prospect email)
  const tokenRunId = verifyBookingRunToken(runToken)
  const matchedRun = tokenRunId
    ? await prisma.agentRun.findFirst({
        where: {
          id: tokenRunId,
          status: 'active',
          agent: { userId: page.userId },
        },
        include: { lead: { select: { id: true, firstName: true, lastName: true, company: true, email: true, phone: true } } },
      })
    : await prisma.agentRun.findFirst({
        where: {
          status: 'active',
          currentStep: { in: ['meeting_proposed', 'booking', 'waiting_reply'] },
          agent: { userId: page.userId },
          lead: { email: { equals: normalizedGuestEmail, mode: 'insensitive' } },
        },
        orderBy: { createdAt: 'desc' },
        include: { lead: { select: { id: true, firstName: true, lastName: true, company: true, email: true, phone: true } } },
      })

  const { normalizeWhatsAppDigits } = await import('@/lib/whatsapp/sendHelper')
  const normalizedGuestPhone = normalizeWhatsAppDigits(
    typeof rawGuestPhone === 'string' && rawGuestPhone.trim()
      ? rawGuestPhone
      : matchedRun?.lead?.phone ?? null,
  )

  let booking: {
    id: string
    guestName: string
    guestEmail: string
    guestPhone: string | null
    startAt: Date
    endAt: Date
    notes: string | null
    cancelToken: string
  }

  try {
    booking = await prisma.$transaction(async (tx) => {
      // Lock the MeetingPage row so concurrent requests cannot double-book overlapping slots
      await tx.$queryRaw`SELECT id FROM "MeetingPage" WHERE id = ${page.id} FOR UPDATE`

      const conflict = await tx.booking.findFirst({
        where: {
          meetingPageId: page.id,
          status: 'confirmed',
          startAt: { lt: endAt },
          endAt: { gt: startAt },
        },
        select: { id: true },
      })
      if (conflict) {
        throw Object.assign(new Error('SLOT_CONFLICT'), { code: 'SLOT_CONFLICT' })
      }

      return tx.booking.create({
        data: {
          meetingPageId: page.id,
          guestName: guestName.trim(),
          guestEmail: normalizedGuestEmail,
          guestPhone: normalizedGuestPhone,
          startAt,
          endAt,
          notes: notes?.trim() ?? null,
          status: 'confirmed',
          ...(matchedRun && { agentRunId: matchedRun.id }),
        },
      })
    })
  } catch (err) {
    if (
      (err instanceof Error && err.message === 'SLOT_CONFLICT') ||
      (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
    ) {
      return NextResponse.json({ error: 'This slot is no longer available' }, { status: 409 })
    }
    throw err
  }

  if (matchedRun) {
    try {
      const leadName =
        `${matchedRun.lead.firstName} ${matchedRun.lead.lastName ?? ''}`.trim() || guestName.trim()
      const dealId = await upsertBookedDeal({
        userId: page.userId,
        leadName,
        company: matchedRun.lead.company,
        existingDealId: matchedRun.dealId,
        targetStagePattern: /meeting\s*booked/i,
        fallbackStageName: 'Meeting booked',
        activityTitle: `Booked meeting via ${page.title} (${startAt.toISOString()})`,
      })
      await applyTransition(
        matchedRun,
        {
          type: 'MEETING_BOOKED',
          bookingId: booking.id,
          meetingTime: booking.startAt,
          endAt: booking.endAt,
          dealId,
        },
        { userId: page.userId, leadEmail: matchedRun.lead.email },
      )
    } catch (err) {
      console.error('[meetings/book] Booked AgentRun transition failed:', err)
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

  // Schedule WhatsApp confirmation + 24h & 15m no-show prevention reminders when guestPhone is present
  let whatsappRemindersScheduled = 0
  if (normalizedGuestPhone) {
    if (matchedRun?.lead && !matchedRun.lead.phone) {
      await prisma.lead
        .update({ where: { id: matchedRun.lead.id }, data: { phone: normalizedGuestPhone } })
        .catch(() => {})
    }

    try {
      const { ensureUserWaOrg, sendWhatsAppSmart } = await import('@/lib/whatsapp')
      const org = await ensureUserWaOrg(page.userId)
      const optedOut = await Promise.resolve(
        prisma.wa_opt_out?.findFirst?.({
          where: {
            OR: [
              { orgId: org.id, phone: normalizedGuestPhone },
              { userId: page.userId, phone: normalizedGuestPhone },
            ],
          },
          select: { id: true },
        }),
      ).catch(() => null)

      if (!optedOut) {
        const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://outreachai.in').replace(/\/$/, '')
        const reschedUrl = `${appUrl}/meet/${page.slug}?phone=${encodeURIComponent(normalizedGuestPhone)}`
        const whenFormatted = formatBookingWhenInTz(booking.startAt, page.timezone)
        const jid = `${normalizedGuestPhone}@s.whatsapp.net`

        const createScheduledBookingReminder = async (message: string, scheduledAt: Date) => {
          const created = await prisma.wa_scheduled_message.create({
            data: {
              orgId: org.id,
              chatId: jid,
              orgPhone: 'default',
              bookingId: booking.id,
              message,
              scheduledAt,
              status: 'pending',
            },
          })
          const { dispatchWaScheduledJob } = await import('@/lib/queues/whatsapp.queue')
          await dispatchWaScheduledJob(
            {
              id: created.id,
              orgId: org.id,
              chatId: created.chatId,
              orgPhone: created.orgPhone,
              message: created.message,
            },
            created.scheduledAt,
          ).catch(() => {})
          return created
        }

        const confirmMsg = `Hi ${booking.guestName}! Your ${page.title} (${page.duration} min) is confirmed for ${whenFormatted}. Reply CONFIRM to lock it in, or RESCHEDULE anytime: ${reschedUrl}`

        // Attempt instant send if a live Baileys QR socket is connected, otherwise enqueue in scheduled queue
        const immediate = await sendWhatsAppSmart({
          userId: page.userId,
          toPhone: normalizedGuestPhone,
          message: confirmMsg,
        }).catch(() => null)
        if (!immediate?.ok) {
          await createScheduledBookingReminder(confirmMsg, new Date())
          whatsappRemindersScheduled++
        }

        const t24h = new Date(booking.startAt.getTime() - 24 * 3600_000)
        if (t24h.getTime() > Date.now() + 60_000) {
          await createScheduledBookingReminder(
            `24h Reminder: ${page.title} tomorrow (${whenFormatted}). Reply CONFIRM to confirm attendance or RESCHEDULE to pick a new time: ${reschedUrl}`,
            t24h,
          )
          whatsappRemindersScheduled++
        }

        const t15m = new Date(booking.startAt.getTime() - 15 * 60_000)
        if (t15m.getTime() > Date.now() + 60_000) {
          await createScheduledBookingReminder(
            `Starting in 15 minutes: ${page.title}! Reply RESCHEDULE if you need another slot: ${reschedUrl}`,
            t15m,
          )
          whatsappRemindersScheduled++
        }
      }
    } catch (err) {
      console.error('[meetings/book] WhatsApp reminder scheduling warning:', err)
    }
  }

  await runWorkflowsForEvent('booking.confirmed', page.userId, {
    bookingId: booking.id,
    guestEmail: booking.guestEmail,
    guestPhone: normalizedGuestPhone,
    startAt: booking.startAt.toISOString(),
  }).catch(() => {})

  return NextResponse.json({
    booking: {
      id: booking.id,
      startAt: booking.startAt.toISOString(),
      endAt: booking.endAt.toISOString(),
      cancelToken: booking.cancelToken,
      guestName: booking.guestName,
      guestPhone: booking.guestPhone,
      whatsappRemindersScheduled,
    },
  })
}
