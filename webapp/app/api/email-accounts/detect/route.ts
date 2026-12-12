import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { checkRateLimit } from '@/lib/rateLimit'
import { detectMailSettings, emailDomain } from '@/lib/mailSettings'

// Tells the connect form which provider an address belongs to, so it can ask
// for the right kind of password and link to where an app password is made.
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!checkRateLimit(`email-detect:${userId}`, 30, 60_000).allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const body = await req.json().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email.trim() : ''
  if (!emailDomain(email)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })

  const preset = await detectMailSettings(email)
  return NextResponse.json({ preset })
}
