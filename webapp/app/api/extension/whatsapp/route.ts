import { NextRequest, NextResponse } from 'next/server'
import { jwtVerify } from 'jose'
import { auth } from '@/lib/auth'
import { getJwtSecret } from '@/lib/jwtSecret'
import { recordManualWaMeSend, sendWhatsAppSmart } from '@/lib/whatsapp'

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
  const leadName = typeof body.leadName === 'string' ? body.leadName : null

  if (!toPhone || !message) {
    return NextResponse.json(
      { error: 'toPhone and message are required' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  try {
    const res = await sendWhatsAppSmart({ userId, toPhone, message })
    if (!res.ok) {
      await recordManualWaMeSend({
        userId,
        toPhone: res.cleanPhone,
        leadName,
        message,
      }).catch(() => {})
    }
    return NextResponse.json({ success: true, data: res }, { status: 200, headers: CORS_HEADERS })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to send WhatsApp' },
      { status: 400, headers: CORS_HEADERS },
    )
  }
}
