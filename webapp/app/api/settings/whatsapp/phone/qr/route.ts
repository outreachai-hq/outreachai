import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { auth } from '@/lib/auth'
import { ensureUserWaOrg, getActiveWorkerStatus, sessionService } from '@/lib/whatsapp'

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const phone = req.nextUrl.searchParams.get('phone')
  if (!phone) return NextResponse.json({ error: 'phone required' }, { status: 400 })

  const org = await ensureUserWaOrg(session.user.id)
  const raw = await sessionService.getQrCodeAsync(phone, org.id)
  if (!raw) {
    const workerStatus = await getActiveWorkerStatus().catch(() => ({ online: false }))
    return NextResponse.json(
      {
        error: workerStatus.online
          ? 'QR code is still generating — wait 2 seconds and click Refresh QR (or Restart).'
          : 'Live QR & 8-Digit Pairing require the 24/7 Baileys Worker (npm run worker:whatsapp) to hold a persistent WebSocket. Without a worker, OutreachAI automatically uses Serverless wa.me Instant Send.',
        workerOnline: workerStatus.online,
      },
      { status: 404 },
    )
  }

  const dataUrl = await QRCode.toDataURL(raw, { width: 240, margin: 2 })
  return NextResponse.json({ dataUrl })
}
