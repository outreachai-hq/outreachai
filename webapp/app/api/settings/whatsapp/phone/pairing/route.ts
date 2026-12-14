import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { ensureUserWaOrg, getActiveWorkerStatus, sessionService } from '@/lib/whatsapp'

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
    const isSocketClosed = /connection closed|stream errored|timed out|not connected|still initializing|socket/i.test(
      rawMsg,
    )
    const friendlyError =
      isSocketClosed && !workerStatus.online
        ? '8-Digit Pairing requires the 24/7 Baileys Worker (npm run worker:whatsapp) to hold a persistent WhatsApp WebSocket. Without a worker, OutreachAI automatically uses Serverless wa.me Instant Send.'
        : isSocketClosed
          ? `WhatsApp socket is reconnecting (${rawMsg}) — wait 3 seconds or click Restart, then request a new code.`
          : rawMsg
    return NextResponse.json({ error: friendlyError, workerOnline: workerStatus.online }, { status: 400 })
  }
}
