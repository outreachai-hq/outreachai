import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

// GET — list all WhatsApp phone sessions from OutreachAI's native Baileys engine
export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const org = await ensureUserWaOrg(session.user.id)
  const phones = await sessionService.getAllPhonesMerged(org.id)
  return NextResponse.json(phones)
}

// POST — create, restart, reset, delete, or save active WhatsApp phone session natively
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { action, phone } = await req.json().catch(() => ({}))

  if (action === 'save_phone' && phone) {
    await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: String(phone) } })
    return NextResponse.json({ ok: true })
  }

  const org = await ensureUserWaOrg(session.user.id)

  if (action === 'create') {
    const created = await sessionService.createPhone(org.id)
    return NextResponse.json({ success: true, data: created })
  }

  if (action === 'restart' && phone) {
    await sessionService.restartPhone(String(phone), org.id)
    return NextResponse.json({ success: true })
  }

  if (action === 'reset' && phone) {
    await sessionService.resetPhone(String(phone), org.id)
    return NextResponse.json({ success: true })
  }

  if (action === 'delete' && phone) {
    await sessionService.deletePhone(String(phone), org.id)
    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { waPhone: true },
    })
    if (user?.waPhone === phone) {
      await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: null } })
    }
    return NextResponse.json({ success: true })
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
}
