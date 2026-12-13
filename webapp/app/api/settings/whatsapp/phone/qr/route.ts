import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { auth } from '@/lib/auth'
import { safeDecrypt } from '@/lib/encryption'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const phone = req.nextUrl.searchParams.get('phone')
  if (!phone) return NextResponse.json({ error: 'phone required' }, { status: 400 })

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { waApiKey: true, waBaseUrl: true },
  })
  const apiKey = user?.waApiKey ? (safeDecrypt(user.waApiKey) ?? null) : null
  const baseUrl = user?.waBaseUrl?.trim() || null

  if (apiKey && baseUrl) {
    const res = await fetch(`${baseUrl}/api/v2/wa/phones/qr`, {
      headers: { Authorization: `Bearer ${apiKey}`, 'x-phone': phone },
    })
    if (!res.ok) {
      return NextResponse.json({ error: 'QR not ready yet — please wait a moment.' }, { status: 404 })
    }
    const raw = await res.text()
    const dataUrl = await QRCode.toDataURL(raw, { width: 240, margin: 2 })
    return NextResponse.json({ dataUrl })
  }

  const org = await ensureUserWaOrg(session.user.id)
  const raw = sessionService.getQrCode(phone, org.id)
  if (!raw) {
    return NextResponse.json(
      { error: 'QR not ready yet — click Restart if running in a persistent Docker/Node server.' },
      { status: 404 },
    )
  }
  const dataUrl = await QRCode.toDataURL(raw, { width: 240, margin: 2 })
  return NextResponse.json({ dataUrl })
}
