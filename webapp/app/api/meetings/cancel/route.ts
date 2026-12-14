import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { applyTransition } from '@/lib/booked/runner'

// Public — no auth required.
// GET  /api/meetings/cancel?token=...  shows a confirmation page (no side effects).
// POST /api/meetings/cancel?token=...  cancels the booking.
//
// Cancelling on GET is unsafe: corporate mail scanners (e.g. Outlook Safe Links)
// pre-fetch every link in an email, which would silently cancel real meetings
// and close the linked Booked agent run.

const HTML_HEADERS = { 'Content-Type': 'text/html; charset=utf-8' }

async function findBooking(token: string) {
  return prisma.booking.findUnique({
    where: { cancelToken: token },
    include: { meetingPage: { select: { title: true, timezone: true } } },
  })
}

function formatWhen(startAt: Date, timezone: string | null | undefined): string {
  const opts: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }
  try {
    return startAt.toLocaleString('en-US', { ...opts, timeZone: timezone || 'UTC' })
  } catch {
    return startAt.toLocaleString('en-US', { ...opts, timeZone: 'UTC' })
  }
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('token')
  if (!token) {
    return new NextResponse(htmlPage('Missing token', 'No cancellation token was provided.', false), {
      status: 400,
      headers: HTML_HEADERS,
    })
  }

  const booking = await findBooking(token)
  if (!booking) {
    return new NextResponse(
      htmlPage('Invalid link', 'This cancellation link is invalid or has already been used.', false),
      { status: 404, headers: HTML_HEADERS },
    )
  }

  if (booking.status === 'cancelled') {
    return new NextResponse(htmlPage('Already cancelled', 'This booking has already been cancelled.', true), {
      status: 200,
      headers: HTML_HEADERS,
    })
  }

  const when = formatWhen(booking.startAt, booking.meetingPage.timezone)
  return new NextResponse(
    htmlPage(
      'Cancel this meeting?',
      `${escapeHtml(booking.meetingPage.title)} on ${escapeHtml(when)}.`,
      true,
      { formAction: `/api/meetings/cancel?token=${encodeURIComponent(token)}` },
    ),
    { status: 200, headers: HTML_HEADERS },
  )
}

export async function POST(req: NextRequest) {
  let token = req.nextUrl.searchParams.get('token')
  if (!token) {
    const body = await req.json().catch(() => null)
    if (body && typeof body.token === 'string' && body.token.trim()) {
      token = body.token.trim()
    }
  }
  if (!token) {
    return new NextResponse(htmlPage('Missing token', 'No cancellation token was provided.', false), {
      status: 400,
      headers: HTML_HEADERS,
    })
  }

  const booking = await findBooking(token)
  if (!booking) {
    return new NextResponse(
      htmlPage('Invalid link', 'This cancellation link is invalid or has already been used.', false),
      { status: 404, headers: HTML_HEADERS },
    )
  }

  // Conditional update so two clicks cannot both run the side effects below.
  const cancelled = await prisma.booking.updateMany({
    where: { id: booking.id, status: { not: 'cancelled' } },
    data: { status: 'cancelled' },
  })
  if (cancelled.count === 0) {
    return new NextResponse(htmlPage('Already cancelled', 'This booking has already been cancelled.', true), {
      status: 200,
      headers: HTML_HEADERS,
    })
  }

  // Delete/cancel all pending / awaiting_phone WhatsApp meeting reminders for this booking
  await Promise.resolve(
    prisma.wa_scheduled_message?.deleteMany?.({
      where: {
        bookingId: booking.id,
        status: { in: ['pending', 'awaiting_phone'] },
      },
    }),
  ).catch(() => {})

  if (booking.agentRunId) {
    const run = await prisma.agentRun.findUnique({
      where: { id: booking.agentRunId },
      include: {
        agent: { select: { userId: true } },
        lead: { select: { email: true } },
      },
    })
    if (run && !run.meetingVerified && run.status !== 'completed') {
      await applyTransition(
        run,
        { type: 'MEETING_CANCELED_OR_DISPUTED', reason: 'Meeting canceled by guest', now: new Date() },
        { userId: run.agent.userId, leadEmail: run.lead.email },
      ).catch(() => {})
    }
  }

  const when = formatWhen(booking.startAt, booking.meetingPage.timezone)
  return new NextResponse(
    htmlPage('Booking cancelled', `Your booking on ${escapeHtml(when)} has been cancelled.`, true),
    { status: 200, headers: HTML_HEADERS },
  )
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function htmlPage(
  title: string,
  message: string,
  success: boolean,
  opts?: { formAction?: string },
): string {
  const icon = opts?.formAction ? '&#x1F4C5;' : success ? '&#x2705;' : '&#x274C;'
  const color = opts?.formAction ? '#111827' : success ? '#16a34a' : '#dc2626'
  const homeUrl = (process.env.NEXT_PUBLIC_APP_URL ?? '/').replace(/\/$/, '') || '/'
  const action = opts?.formAction
    ? `<form method="post" action="${escapeHtml(opts.formAction)}"><button type="submit">Yes, cancel meeting</button></form>`
    : `<a href="${escapeHtml(homeUrl)}">Go to OutreachAI</a>`
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex" />
  <title>${title} — OutreachAI</title>
  <style>
    body { font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f9fafb; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 48px 40px; max-width: 420px; text-align: center; box-shadow: 0 1px 4px rgba(0,0,0,0.06); }
    .icon { font-size: 48px; margin-bottom: 16px; }
    h1 { font-size: 1.5rem; font-weight: 700; color: ${color}; margin: 0 0 8px; }
    p { color: #6b7280; font-size: 0.95rem; margin: 0 0 24px; line-height: 1.5; }
    a, button { display: inline-block; padding: 10px 24px; background: #0A66C2; color: #fff; border: 0; border-radius: 8px; text-decoration: none; font-weight: 600; font-size: 0.9rem; cursor: pointer; }
    a:hover { background: #0855a5; }
    button { background: #dc2626; }
    button:hover { background: #b91c1c; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${icon}</div>
    <h1>${title}</h1>
    <p>${message}</p>
    ${action}
  </div>
</body>
</html>`
}
