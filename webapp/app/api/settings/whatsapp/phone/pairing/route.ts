import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { phone, phoneNumber } = await req.json().catch(() => ({}))
  if (!phone || !phoneNumber) {
    return NextResponse.json({ error: 'phone and phoneNumber required' }, { status: 400 })
  }

  try {
    const org = await ensureUserWaOrg(session.user.id)
    const code = await sessionService.requestPairingCode(String(phone), String(phoneNumber), org.id)
    return NextResponse.json({ code })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to request pairing code' },
      { status: 400 },
    )
  }
}
