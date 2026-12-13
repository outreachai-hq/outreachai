import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { encrypt, safeDecrypt } from '@/lib/encryption'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg } from '@/lib/whatsapp'

function maskKey(plainOrEncrypted: string | null, isPlain = false): string | null {
  if (!plainOrEncrypted) return null
  const raw = isPlain ? plainOrEncrypted : safeDecrypt(plainOrEncrypted)
  if (!raw || raw.length <= 4) return '****'
  return `${'*'.repeat(Math.max(raw.length - 4, 4))}${raw.slice(-4)}`
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const [user, org] = await Promise.all([
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { waApiKey: true, waPhone: true, waWebhookSecret: true },
    }),
    ensureUserWaOrg(session.user.id),
  ])

  return NextResponse.json({
    engine: 'native_baileys',
    orgId: org.id,
    waApiKey: maskKey(org.apiKey, true) ?? maskKey(user?.waApiKey ?? null),
    waPhone: user?.waPhone ?? null,
    waWebhookSecret: maskKey(user?.waWebhookSecret ?? null),
    signingKey: org.webhookSigningKey ?? null,
  })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { waPhone, waWebhookSecret, regenerateApiKey } = await req.json().catch(() => ({}))

  if (regenerateApiKey) {
    const org = await ensureUserWaOrg(session.user.id)
    const { whatsappService } = await import('@/lib/whatsapp')
    await whatsappService.regenerateSigningKey(org.id)
    return NextResponse.json({ ok: true })
  }

  const data: Record<string, string | null> = {}
  if (waPhone?.trim()) data.waPhone = waPhone.trim()
  if (waWebhookSecret?.trim()) data.waWebhookSecret = encrypt(waWebhookSecret.trim())

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No fields provided' }, { status: 400 })
  }

  await prisma.user.update({ where: { id: session.user.id }, data })
  return NextResponse.json({ ok: true })
}

export async function DELETE() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  await prisma.user.update({
    where: { id: session.user.id },
    data: { waPhone: null, waWebhookSecret: null },
  })
  return NextResponse.json({ ok: true })
}
