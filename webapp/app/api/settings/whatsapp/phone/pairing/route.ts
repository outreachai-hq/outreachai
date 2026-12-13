import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { safeDecrypt } from '@/lib/encryption'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { phone, phoneNumber } = await req.json().catch(() => ({}))
  if (!phone || !phoneNumber) {
    return NextResponse.json({ error: 'phone and phoneNumber required' }, { status: 400 })
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { waApiKey: true, waBaseUrl: true },
  })
  const apiKey = user?.waApiKey ? (safeDecrypt(user.waApiKey) ?? null) : null
  const baseUrl = user?.waBaseUrl?.trim() || null

  if (apiKey && baseUrl) {
    const res = await fetch(`${baseUrl}/api/v2/wa/phones/pairing-code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-phone': phone,
      },
      body: JSON.stringify({ phone_number: phoneNumber }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return NextResponse.json({ error: data?.message ?? 'Failed to get pairing code' }, { status: res.status })
    }
    return NextResponse.json({ code: data.code ?? data?.data?.code })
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
