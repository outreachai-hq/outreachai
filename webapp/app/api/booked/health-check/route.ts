import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { checkEmailAccountHealth } from '@/lib/booked/health'

export const maxDuration = 30

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const emailAccountId = typeof body?.emailAccountId === 'string' ? body.emailAccountId : null

  const account = emailAccountId
    ? await prisma.emailAccount.findFirst({
        where: { id: emailAccountId, userId: session.user.id },
      })
    : await prisma.emailAccount.findFirst({
        where: { userId: session.user.id, isDefault: true },
      })

  if (!account) {
    return NextResponse.json({ error: 'Email account not found' }, { status: 404 })
  }

  const report = await checkEmailAccountHealth(account)
  return NextResponse.json({ report })
}
