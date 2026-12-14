import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  MAX_BOOKING_DAYS_AHEAD,
  candidateSlotsForDate,
  formatSlotLabel,
} from '@/lib/meetingSlots'

const DEMO_SLUGS = new Set(['booked-demo', 'demo'])

// Public — no auth required.
// GET /api/meetings/[slug]/slots?date=YYYY-MM-DD
// Returns available slots for a date, interpreted in the page's own timezone
// (weeklyHours are wall-clock hours in MeetingPage.timezone).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params
  const dateParam = req.nextUrl.searchParams.get('date')

  if (!dateParam || !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return NextResponse.json({ error: 'date query param required (YYYY-MM-DD)' }, { status: 400 })
  }

  let page = await prisma.meetingPage.findUnique({ where: { slug } })
  if ((!page || !page.active) && DEMO_SLUGS.has(slug)) {
    const { ensureDemoUserProvisioned } = await import('@/lib/judgeSandbox')
    const demoUser = await ensureDemoUserProvisioned().catch(() => null)
    if (demoUser) {
      page = await prisma.meetingPage.findUnique({ where: { userId: demoUser.id } })
    }
  }
  if (!page || !page.active) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }

  const candidates = candidateSlotsForDate(page, dateParam)
  if (candidates.length === 0) {
    return NextResponse.json({ slots: [] })
  }

  const rangeStart = candidates[0].startAt
  const rangeEnd = candidates[candidates.length - 1].endAt
  const existingBookings = await prisma.booking.findMany({
    where: {
      meetingPageId: page.id,
      status: 'confirmed',
      startAt: { lt: rangeEnd },
      endAt: { gt: rangeStart },
    },
    select: { startAt: true, endAt: true },
  })

  const now = Date.now()
  const earliest = now + page.bufferMins * 60_000
  const latest = now + MAX_BOOKING_DAYS_AHEAD * 86_400_000

  const availableSlots = candidates.filter((slot) => {
    const start = slot.startAt.getTime()
    if (start <= earliest || start > latest) return false
    return !existingBookings.some(
      (b) => b.startAt.getTime() < slot.endAt.getTime() && b.endAt.getTime() > start,
    )
  })

  return NextResponse.json({
    slots: availableSlots.map((s) => ({
      startAt: s.startAt.toISOString(),
      endAt: s.endAt.toISOString(),
      label: formatSlotLabel(s.startAt, page.timezone),
    })),
  })
}
