import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// GET — list all WhatsApp phone sessions from OutreachAI's native Baileys engine
export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const org = await ensureUserWaOrg(session.user.id)
  const [phones, dbLabels] = await Promise.all([
    sessionService.getAllPhonesMerged(org.id),
    prisma.wa_phone
      .findMany({
        where: { orgId: org.id },
        select: { phoneId: true, phoneLabel: true, displayName: true },
      })
      .catch(() => []),
  ])
  const metaByPhoneId = new Map(dbLabels.map((r) => [r.phoneId, r]))
  const enriched = phones.map((p) => {
    const meta = metaByPhoneId.get(p.phone_id)
    const existingLabel = (p as { phone_label?: string | null }).phone_label
    const existingDisplay = (p as { display_name?: string | null }).display_name
    return {
      ...p,
      phone_label: existingLabel ?? meta?.phoneLabel ?? null,
      display_name: existingDisplay ?? meta?.displayName ?? null,
    }
  })
  return NextResponse.json(enriched)
}

// POST — create, restart, reset, delete, or save active WhatsApp phone session natively
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { action, phone, phoneLabel, label } = await req.json().catch(() => ({}))

  if (action === 'save_phone' && phone) {
    await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: String(phone) } })
    return NextResponse.json({ ok: true })
  }

  const org = await ensureUserWaOrg(session.user.id)

  if (action === 'create') {
    const rawLabel = typeof phoneLabel === 'string' ? phoneLabel : typeof label === 'string' ? label : ''
    const cleanLabel = rawLabel.trim() ? rawLabel.trim().slice(0, 80) : null
    const created = await sessionService.createPhone(org.id)
    if (cleanLabel && created?.phone_id) {
      await prisma.wa_phone
        .upsert({
          where: { phoneId: created.phone_id },
          create: {
            phoneId: created.phone_id,
            orgId: org.id,
            phoneLabel: cleanLabel,
            waState: created.is_ready ? 'CONNECTED' : 'DISCONNECTED',
            isReady: Boolean(created.is_ready),
            isBrowserOpen: true,
          },
          update: { phoneLabel: cleanLabel },
        })
        .catch(() => {})
    }
    return NextResponse.json({
      success: true,
      data: {
        ...created,
        phone_label: cleanLabel ?? (created as { phone_label?: string | null }).phone_label ?? null,
      },
    })
  }

  if (action === 'update_label' && phone) {
    const rawLabel = typeof phoneLabel === 'string' ? phoneLabel : typeof label === 'string' ? label : ''
    const cleanLabel = rawLabel.trim() ? rawLabel.trim().slice(0, 80) : null
    await prisma.wa_phone
      .updateMany({
        where: { orgId: org.id, OR: [{ phoneId: String(phone) }, { orgPhone: String(phone) }] },
        data: { phoneLabel: cleanLabel },
      })
      .catch(() => {})
    return NextResponse.json({ success: true, phone_label: cleanLabel })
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
