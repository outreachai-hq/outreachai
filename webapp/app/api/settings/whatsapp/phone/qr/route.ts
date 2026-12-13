import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { auth } from '@/lib/auth'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const phone = req.nextUrl.searchParams.get('phone')
  if (!phone) return NextResponse.json({ error: 'phone required' }, { status: 400 })

  const org = await ensureUserWaOrg(session.user.id)
  const raw = await sessionService.getQrCodeAsync(phone, org.id)
  if (!raw) {
    return NextResponse.json(
      { error: 'QR not ready yet — click Restart if running in a persistent Docker/Node server.' },
      { status: 404 },
    )
  }

  const dataUrl = await QRCode.toDataURL(raw, { width: 240, margin: 2 })
  return NextResponse.json({ dataUrl })
}
