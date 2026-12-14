import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// Auth-gated. GET returns bookings for the logged-in user's MeetingPage.
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const page = await prisma.meetingPage.findUnique({
    where: { userId: session.user.id },
  })

  if (!page) {
    return NextResponse.json({ bookings: [], slug: null })
  }

  const showAll = req.nextUrl.searchParams.get('all') === '1'
  const tab = req.nextUrl.searchParams.get('tab')
  const now = new Date()

  const bookings = await prisma.booking.findMany({
    where: {
      meetingPageId: page.id,
      ...(showAll
        ? {}
        : tab === 'past'
          ? { OR: [{ endAt: { lt: now } }, { status: 'cancelled' }] }
          : { endAt: { gte: now }, status: 'confirmed' }),
    },
    orderBy: { startAt: tab === 'past' ? 'desc' : 'asc' },
  })

  return NextResponse.json({
    bookings: bookings.map((b) => ({
      id: b.id,
      guestName: b.guestName,
      guestEmail: b.guestEmail,
      startAt: b.startAt.toISOString(),
      endAt: b.endAt.toISOString(),
      notes: b.notes,
      status: b.status,
      cancelToken: b.cancelToken,
    })),
    slug: page.slug,
  })
}
