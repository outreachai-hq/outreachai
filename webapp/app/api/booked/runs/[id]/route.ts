import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET(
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
    include: {
      lead: true,
      events: {
        orderBy: { createdAt: 'asc' },
      },
      outcomes: {
        orderBy: { createdAt: 'asc' },
      },
    },
  })

  if (!run) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  const [emails, booking, pendingDrafts] = await Promise.all([
    prisma.emailMessage.findMany({
      where: { agentRunId: run.id, userId: session.user.id },
      orderBy: { sentAt: 'asc' },
      select: {
        id: true,
        to: true,
        subject: true,
        body: true,
        status: true,
        messageId: true,
        sentAt: true,
        repliedAt: true,
      },
    }),
    run.bookingId
      ? prisma.booking.findUnique({
          where: { id: run.bookingId },
          select: {
            id: true,
            guestName: true,
            guestEmail: true,
            startAt: true,
            endAt: true,
            status: true,
            noShowAt: true,
          },
        })
      : Promise.resolve(null),
    prisma.draftMessage.findMany({
      where: { agentRunId: run.id, userId: session.user.id, status: { in: ['pending', 'edited'] } },
      select: { id: true, subject: true, body: true, status: true },
    }),
  ])

  return NextResponse.json({ run, emails, booking, pendingDrafts })
}
