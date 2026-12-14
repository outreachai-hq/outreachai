import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getJwtSecret } from '@/lib/jwtSecret'
import {
  ensureUserWaOrg,
  normalizeWhatsAppDigits,
  recordManualWaMeSend,
  sendWhatsAppSmart,
} from '@/lib/whatsapp'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

async function resolveExtensionUserId(req: NextRequest): Promise<string | null> {
  const authHeader = req.headers.get('authorization') || ''
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim()
    try {
      const { payload } = await jwtVerify(token, getJwtSecret())
      if (typeof payload.sub === 'string' && payload.sub) return payload.sub
    } catch {}
  }
  const session = await auth().catch(() => null)
  return session?.user?.id ?? null
}

export async function POST(req: NextRequest) {
  const userId = await resolveExtensionUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: CORS_HEADERS })
  }

  const body = await req.json().catch(() => ({}))
  const toPhone = String(body.toPhone || '').trim()
  const message = String(body.message || '').trim()
  const leadName =
    typeof body.leadName === 'string' && body.leadName.trim() ? body.leadName.trim() : null
  const company =
    typeof body.company === 'string' && body.company.trim() ? body.company.trim() : null

  if (!toPhone || !message) {
    return NextResponse.json(
      { error: 'toPhone and message are required' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  const cleanPhone = normalizeWhatsAppDigits(toPhone)
  if (!cleanPhone) {
    return NextResponse.json(
      { error: 'Invalid WhatsApp phone number (enter 7–15 digits including country code)' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  const org = await ensureUserWaOrg(userId).catch(() => null)
  const optedOut = await Promise.resolve(
    prisma.wa_opt_out?.findFirst?.({
      where: {
        OR: [
          ...(org?.id ? [{ orgId: org.id, phone: cleanPhone }] : []),
          { userId, phone: cleanPhone },
        ],
      },
      select: { id: true },
    }),
  ).catch(() => null)
  if (optedOut) {
    return NextResponse.json(
      { error: 'Recipient opted out via STOP' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  const displayLeadName = leadName
    ? company
      ? `${leadName} (${company})`
      : leadName
    : company || null

  if (company) {
    const tail10 = cleanPhone.slice(-10)
    await Promise.resolve(
      prisma.lead?.updateMany?.({
        where: {
          leadList: { userId },
          phone: { contains: tail10 },
          OR: [{ company: null }, { company: '' }],
        },
        data: { company },
      }),
    ).catch(() => {})
  }

  try {
    const res = await sendWhatsAppSmart({ userId, toPhone: cleanPhone, message })
    if (!res.ok) {
      await recordManualWaMeSend({
        userId,
        toPhone: res.cleanPhone,
        leadName: displayLeadName,
        message,
      }).catch(() => {})
    } else if (displayLeadName) {
      await Promise.resolve(
        prisma.conversation?.updateMany?.({
          where: {
            userId,
            channel: 'whatsapp',
            smsPhone: res.cleanPhone,
            participantName: `+${res.cleanPhone}`,
          },
          data: { participantName: displayLeadName },
        }),
      ).catch(() => {})
    }
    return NextResponse.json(
      { success: true, data: res, leadName: leadName ?? undefined, company: company ?? undefined },
      { status: 200, headers: CORS_HEADERS },
    )
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to send WhatsApp' },
      { status: 400, headers: CORS_HEADERS },
    )
  }
}
