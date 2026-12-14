import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, renderQrDataUrl, sessionService } from '@/lib/whatsapp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const phone = req.nextUrl.searchParams.get('phone')
  if (!phone) return NextResponse.json({ error: 'phone required' }, { status: 400 })

  const org = await ensureUserWaOrg(session.user.id)

  const dbRow = await prisma.wa_phone
    .findFirst({
      where: {
        orgId: org.id,
        OR: [{ phoneId: phone }, { orgPhone: phone }],
      },
      select: { phoneId: true, orgPhone: true, isReady: true },
    })
    .catch(() => null)

  if (dbRow?.isReady) {
    return NextResponse.json({
      connected: true,
      phoneId: dbRow.phoneId,
      orgPhone: dbRow.orgPhone,
    })
  }

  const raw = await sessionService.getQrCodeAsync(phone, org.id)
  if (!raw) {
    return NextResponse.json(
      { error: 'Generating encrypted WhatsApp QR code — wait 2 seconds and click Refresh QR.' },
      { status: 404 },
    )
  }

  const dataUrl = await renderQrDataUrl(raw)
  if (!dataUrl) {
    return NextResponse.json({ error: 'Could not render QR image' }, { status: 500 })
  }
  return NextResponse.json({ dataUrl, qr: raw, phoneId: dbRow?.phoneId ?? phone })
}
