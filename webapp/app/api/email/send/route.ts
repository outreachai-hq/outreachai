import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { isWithinSendWindow, parseSendWindow } from '@/lib/timezone'
import { applyVars } from '@/lib/sequenceRunner'
import { sendViaAccount } from '@/lib/email/transport'

const RATE_LIMIT = 10
const WINDOW_MS  = 60_000

async function checkRateLimit(userId: string): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS)
  const count = await prisma.emailMessage.count({ where: { userId, sentAt: { gte: since } } })
  return count < RATE_LIMIT
}


function buildHtml(text: string, trackingId: string, appUrl: string): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  // Wrap bare URLs with click-tracking
  const linked = escaped.replace(
    /(https?:\/\/[^\s<>"]+)/g,
    (url) => `<a href="${appUrl}/api/email/track/click?id=${trackingId}&url=${encodeURIComponent(url)}">${url}</a>`
  )
  const withBr = linked.replace(/\n/g, '<br>\n')
  const pixel  = `<img src="${appUrl}/api/email/track/open?id=${trackingId}" width="1" height="1" style="display:none" alt="" />`
  return `<!DOCTYPE html><html><body style="font-family:sans-serif;font-size:14px;line-height:1.6">${withBr}${pixel}</body></html>`
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  if (!await checkRateLimit(userId))
    return NextResponse.json({ error: 'Rate limit: max 10 emails per minute' }, { status: 429 })

  const body = await req.json().catch(() => ({}))
  const { emailAccountId, to, subject, bodyText, vars = {}, contactId, campaignId } = body

  if (!emailAccountId || !to || !subject || !bodyText)
    return NextResponse.json({ error: 'emailAccountId, to, subject, bodyText required' }, { status: 400 })

  // Timezone send-window guard
  if (campaignId) {
    const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, userId } })
    if (campaign) {
      const [start, end] = parseSendWindow(campaign.sendWindow)
      if (!isWithinSendWindow(campaign.timezone, start, end)) {
        return NextResponse.json(
          { error: `Outside send window (${start}:00–${end}:00 ${campaign.timezone})` },
          { status: 425 }
        )
      }
    }
  }

  const account = await prisma.emailAccount.findFirst({ where: { id: emailAccountId, userId } })
  if (!account) return NextResponse.json({ error: 'Email account not found' }, { status: 404 })
  // SES, SendGrid and the 1-Click relay need no SMTP host; plain SMTP accounts do.
  const usesApiTransport = ['ses', 'sendgrid', 'resend'].includes(account.provider)
  if (!usesApiTransport && (!account.smtpHost || !account.smtpUser || !account.smtpPass))
    return NextResponse.json({ error: 'SMTP not configured on this account' }, { status: 400 })

  const finalSubject = applyVars(subject, vars)
  const finalBody    = applyVars(bodyText, vars)

  // Create EmailMessage FIRST to get trackingId for the pixel
  const msg = await prisma.emailMessage.create({
    data: { userId, emailAccountId: account.id, contactId: contactId ?? null, to, subject: finalSubject, body: finalBody, status: 'sent' },
  })

  const appUrl  = process.env.NEXT_PUBLIC_APP_URL ?? ''
  const htmlBody = appUrl ? buildHtml(finalBody, msg.trackingId, appUrl) : undefined

  try {
    // One transport for every provider (SMTP, SES, SendGrid, 1-Click relay).
    await sendViaAccount(account, {
      to,
      subject: finalSubject,
      text: finalBody,
      html: htmlBody ?? finalBody.replace(/\n/g, '<br>'),
    })
  } catch (err: unknown) {
    // Roll back the premature EmailMessage record on SMTP failure
    await prisma.emailMessage.delete({ where: { id: msg.id } }).catch(() => {})
    const message = err instanceof Error ? err.message : 'SMTP error'
    return NextResponse.json({ error: `Failed to send: ${message}` }, { status: 502 })
  }

  return NextResponse.json({ messageId: msg.id, trackingId: msg.trackingId }, { status: 201 })
}
