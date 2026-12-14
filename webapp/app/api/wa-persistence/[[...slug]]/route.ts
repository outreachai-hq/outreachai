import { NextRequest, NextResponse } from 'next/server'
import { resolveWaOrgFromRequest } from '@/lib/whatsapp'
import { handleWaPersistenceSubroute } from '@/lib/whatsapp/persistenceRouter'

export const dynamic = 'force-dynamic'

async function handle(
  req: NextRequest,
  ctx: { params: Promise<{ slug?: string[] }> },
): Promise<Response> {
  const resolved = await resolveWaOrgFromRequest(req)
  if (!resolved) {
    return NextResponse.json(
      { success: false, message: 'WhatsApp API key or active user session required' },
      { status: 401 },
    )
  }
  const { slug = [] } = await ctx.params
  try {
    return await handleWaPersistenceSubroute(req, slug, resolved.org.id, resolved.userId)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Persistence error'
    return NextResponse.json(
      { success: false, message: msg },
      { status: /not found/i.test(msg) ? 404 : 400 },
    )
  }
}

export const GET = handle
export const POST = handle
export const PUT = handle
export const PATCH = handle
export const DELETE = handle
