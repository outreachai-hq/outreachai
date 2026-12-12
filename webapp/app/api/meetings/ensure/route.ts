import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureUserMeetingUrl } from '@/lib/linkedinAutoReply'

// POST /api/meetings/ensure
// Ensures the current user has an active `/meet/{slug}` page and returns its slug & full URL.
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const origin = (req.nextUrl ?? new URL(req.url)).origin
  const page = await ensureUserMeetingUrl(session.user.id, origin)
  return NextResponse.json(page)
}
