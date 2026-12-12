import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { checkEmailAccountHealth } from '@/lib/booked/healthCheck'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const emailAccountId = typeof body.emailAccountId === 'string' ? body.emailAccountId.trim() : ''
  const testConnections = Boolean(body.testConnections)

  if (!emailAccountId) {
    return NextResponse.json({ error: 'emailAccountId is required' }, { status: 400 })
  }

  const result = await checkEmailAccountHealth({
    accountId: emailAccountId,
    userId,
    testConnections,
  })

  if (!result) {
    return NextResponse.json({ error: 'Email account not found' }, { status: 404 })
  }

  return NextResponse.json({ health: result })
}
