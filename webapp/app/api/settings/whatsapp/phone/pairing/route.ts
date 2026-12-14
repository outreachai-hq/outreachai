import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureUserWaOrg, getActiveWorkerStatus, sessionService } from '@/lib/whatsapp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { phone, phoneNumber } = await req.json().catch(() => ({}))
  if (!phone || !phoneNumber) {
    return NextResponse.json(
      { error: 'Enter a valid WhatsApp phone number including country code (e.g. 919876543210).' },
      { status: 400 },
    )
  }

  try {
    const org = await ensureUserWaOrg(session.user.id)
    const code = await sessionService.requestPairingCode(String(phone), String(phoneNumber), org.id)
    return NextResponse.json({ code })
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Failed to request pairing code'
    const workerStatus = await getActiveWorkerStatus().catch(() => ({ online: false }))
    return NextResponse.json({ error: rawMsg, workerOnline: workerStatus.online }, { status: 400 })
  }
}
