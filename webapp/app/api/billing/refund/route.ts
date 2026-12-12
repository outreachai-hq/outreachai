import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { refundOutcome } from '@/lib/billing'
import { checkRateLimit } from '@/lib/rateLimit'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const limit = checkRateLimit(`refund:${session.user.id}`, 10, 60_000)
  if (!limit.allowed) {
    return NextResponse.json({ error: 'Too many requests. Please slow down.' }, { status: 429 })
  }

  const body = await req.json().catch(() => null)
  const outcomeId = typeof body?.outcomeId === 'string' ? body.outcomeId.trim() : ''
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : undefined

  if (!outcomeId) {
    return NextResponse.json({ error: 'outcomeId is required' }, { status: 400 })
  }

  const result = await refundOutcome({
    userId: session.user.id,
    outcomeId,
    reason,
  })

  if (!result.ok) {
    return NextResponse.json(
      { error: 'Outcome not found, already refunded, or older than the 7-day refund window' },
      { status: 409 },
    )
  }

  return NextResponse.json(result)
}
