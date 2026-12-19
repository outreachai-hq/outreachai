import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import { processBulkEmail } from '@/lib/bulkEmail'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function handleCron(req: NextRequest) {
  const cronSecret = cleanEnvSecret(process.env.CRON_SECRET)
  if (!cronSecret && process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 503 })
  }
  if (cronSecret) {
    const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8')
    const provided = Buffer.from(req.headers.get('authorization') ?? '', 'utf8')
    if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  const result = await processBulkEmail({ budgetMs: 50_000 })
  return NextResponse.json({ ok: true, ...result })
}

export const GET = handleCron
export const POST = handleCron
