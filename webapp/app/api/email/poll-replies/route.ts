import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { pollRepliesForAccount } from '@/lib/booked/replyPoller'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const emailAccountId: string | undefined = body.emailAccountId

  const accounts = await prisma.emailAccount.findMany({
    where: { userId, ...(emailAccountId ? { id: emailAccountId } : {}), imapHost: { not: null } },
    select: {
      id: true,
      userId: true,
      email: true,
      imapHost: true,
      imapPort: true,
      smtpUser: true,
      smtpPass: true,
      imapUidValidity: true,
      imapLastUid: true,
    },
  })

  if (accounts.length === 0) {
    return NextResponse.json(
      { error: 'No IMAP-configured accounts found. Add imapHost/imapPort in Settings.' },
      { status: 400 },
    )
  }

  let totalUpdated = 0
  let bookedUpdated = 0
  for (const account of accounts) {
    const out = await pollRepliesForAccount(account)
    totalUpdated += out.crmMatched + out.bookedMatched
    bookedUpdated += out.bookedMatched
  }

  return NextResponse.json({
    checked: accounts.length,
    repliesFound: totalUpdated,
    bookedMatched: bookedUpdated,
  })
}

// Manual status update for a single message
export async function PATCH(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { messageId, status } = await req.json()
  if (!messageId || !status) return NextResponse.json({ error: 'messageId and status required' }, { status: 400 })

  await prisma.emailMessage.updateMany({
    where: { id: messageId, userId },
    data: { status, ...(status === 'replied' ? { repliedAt: new Date() } : {}), ...(status === 'opened' ? { openedAt: new Date() } : {}) },
  })

  return NextResponse.json({ ok: true })
}
