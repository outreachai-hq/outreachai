import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { safeDecrypt } from '@/lib/encryption'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, sessionService } from '@/lib/whatsapp'

async function getWaCredentials(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { waApiKey: true, waPhone: true, waBaseUrl: true },
  })
  const apiKey = user?.waApiKey ? (safeDecrypt(user.waApiKey) ?? null) : null
  const phone = user?.waPhone ?? null
  const baseUrl = user?.waBaseUrl?.trim() || null
  return { apiKey, phone, baseUrl }
}

function waHeaders(apiKey: string, phone?: string | null): HeadersInit {
  const h: HeadersInit = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  }
  if (phone) (h as Record<string, string>)['x-phone'] = phone
  return h
}

// GET — list all phones (uses built-in Baileys engine by default, or external waBaseUrl if set)
export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { apiKey, baseUrl } = await getWaCredentials(session.user.id)
  if (apiKey && baseUrl) {
    const res = await fetch(`${baseUrl}/api/v2/wa/phones/all`, { headers: waHeaders(apiKey) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return NextResponse.json({ error: data?.message ?? 'Failed to list phones' }, { status: res.status })
    }
    const phones = Array.isArray(data) ? data : (data?.data ?? [])
    return NextResponse.json(phones)
  }

  // Built-in embedded Baileys engine (zero external gateway required!)
  const org = await ensureUserWaOrg(session.user.id)
  const phones = await sessionService.getAllPhonesMerged(org.id)
  return NextResponse.json(phones)
}

// POST — create a new phone session, or restart/reset/delete/save one
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { action, phone } = await req.json().catch(() => ({}))

  if (action === 'save_phone' && phone) {
    await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: phone } })
    return NextResponse.json({ ok: true })
  }

  const { apiKey, baseUrl } = await getWaCredentials(session.user.id)
  if (apiKey && baseUrl) {
    if (action === 'create') {
      const res = await fetch(`${baseUrl}/api/v2/wa/phones/create`, {
        method: 'POST',
        headers: waHeaders(apiKey),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return NextResponse.json({ error: data?.message ?? 'Failed to create phone' }, { status: res.status })
      return NextResponse.json(data)
    }
    if (action === 'restart' && phone) {
      const res = await fetch(`${baseUrl}/api/v2/wa/phones/restart`, {
        method: 'POST',
        headers: waHeaders(apiKey, phone),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return NextResponse.json({ error: data?.message ?? 'Failed to restart' }, { status: res.status })
      return NextResponse.json(data)
    }
    if (action === 'delete' && phone) {
      const res = await fetch(`${baseUrl}/api/v2/wa/phones/delete`, {
        method: 'DELETE',
        headers: waHeaders(apiKey, phone),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return NextResponse.json({ error: data?.message ?? 'Failed to delete' }, { status: res.status })
      const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { waPhone: true } })
      if (user?.waPhone === phone) {
        await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: null } })
      }
      return NextResponse.json(data)
    }
  }

  // Built-in embedded Baileys engine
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
    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { waPhone: true } })
    if (user?.waPhone === phone) {
      await prisma.user.update({ where: { id: session.user.id }, data: { waPhone: null } })
    }
    return NextResponse.json({ success: true })
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
}
