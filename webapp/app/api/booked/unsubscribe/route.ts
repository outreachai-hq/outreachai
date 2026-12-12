import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyUnsubscribeToken } from '@/lib/booked/tokens'
import { suppressAcrossUsers } from '@/lib/suppression'

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function unsubscribedPage(email: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Unsubscribed — OutreachAI</title></head>
<body style="font-family:system-ui,sans-serif;max-width:480px;margin:80px auto;text-align:center;color:#374151;padding:0 16px;">
  <h2 style="color:#111827;">You have been unsubscribed</h2>
  <p>${escapeHtml(email)} has been added to our suppression list and will not receive further outreach emails.</p>
</body>
</html>`
}

async function applyUnsubscribe(token: string | null) {
  const verified = verifyUnsubscribeToken(token)
  if (!verified) return null

  await prisma.unsubscribe.upsert({
    where: { email_userId: { email: verified.email, userId: verified.userId } },
    update: {},
    create: { email: verified.email, userId: verified.userId },
  })
  await suppressAcrossUsers(verified.email)

  if (verified.agentRunId) {
    await prisma.agentRun.updateMany({
      where: { id: verified.agentRunId, status: { in: ['active', 'paused'] } },
      data: {
        status: 'completed',
        currentStep: 'closed',
        nextActionAt: null,
        completedAt: new Date(),
        error: 'unsubscribed',
      },
    })
  }

  return verified.email
}

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('t')
  const email = await applyUnsubscribe(token)
  if (!email) {
    return new NextResponse(unsubscribedPage('This address'), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
  }
  return new NextResponse(unsubscribedPage(email), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

// RFC 8058 One-Click Unsubscribe handler for Gmail / Yahoo POST requests
export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get('t')
  const email = await applyUnsubscribe(token)
  if (!email) {
    return NextResponse.json({ error: 'Invalid unsubscribe token' }, { status: 400 })
  }
  return NextResponse.json({ ok: true, unsubscribed: email })
}
