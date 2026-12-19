import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { processBulkEmail } from '@/lib/bulkEmail'

export const maxDuration = 60

// Called in a loop by the open Bulk Mail page so sending is fast while the
// user watches; the cron keeps going (more slowly) after the tab closes.
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const result = await processBulkEmail({ userId, budgetMs: 20_000, maxSends: 10 })
  return NextResponse.json(result)
}
