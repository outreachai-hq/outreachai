import { NextRequest, NextResponse } from 'next/server'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import { handleMcpRequest } from '@/lib/mcp/handle'
import {
  MCP_USER_TOKEN_PREFIX,
  safeEqualStrings,
  verifyMcpUserToken,
} from '@/lib/mcp/tokenAuth'
import { executionTools } from '@/lib/mcp/tools/execution'
import { intelligenceTools } from '@/lib/mcp/tools/intelligence'
import { billingTools } from '@/lib/mcp/tools/billing'
import { whatsappTools } from '@/lib/mcp/tools/whatsapp'
import type { JsonRpcRequest } from '@/lib/mcp/types'

const ALL_TOOLS = [...executionTools, ...intelligenceTools, ...billingTools, ...whatsappTools]

function resolveAuthenticatedUser(
  req: NextRequest,
): { ok: true; userId: string } | { ok: false; status: number; error: string } {
  const header = req.headers.get('Authorization') ?? req.headers.get('authorization') ?? ''
  if (!header.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Unauthorized' }
  }
  const bearer = header.slice(7).trim()
  if (!bearer) {
    return { ok: false, status: 401, error: 'Unauthorized' }
  }

  // 1. Per-user signed HMAC token (`mcp_u1.<payload>.<hmac>`): bind strictly to `verified.sub`
  //    and ignore any caller-supplied `X-User-Id` header completely.
  if (bearer.startsWith(`${MCP_USER_TOKEN_PREFIX}.`)) {
    const verified = verifyMcpUserToken(bearer)
    if (!verified) {
      return { ok: false, status: 401, error: 'Invalid or expired MCP user token' }
    }
    return { ok: true, userId: verified.sub }
  }

  // 2. Legacy raw `MCP_AUTH_TOKEN` + `X-User-Id`: ONLY permitted for verified internal admin
  //    callers (`x-mcp-internal-admin`) or Vitest unit tests (`process.env.VITEST`).
  const rawServerToken = cleanEnvSecret(process.env.MCP_AUTH_TOKEN)
  if (!rawServerToken || !safeEqualStrings(bearer, rawServerToken)) {
    return { ok: false, status: 401, error: 'Unauthorized' }
  }

  const internalAdminSecret = cleanEnvSecret(
    process.env.MCP_INTERNAL_ADMIN_SECRET || process.env.CRON_SECRET,
  )
  const adminHeader = cleanEnvSecret(req.headers.get('x-mcp-internal-admin') ?? undefined)
  const isInternalAdmin =
    Boolean(internalAdminSecret && adminHeader && safeEqualStrings(adminHeader, internalAdminSecret))
  const isVitest = Boolean(process.env.VITEST)

  if (!isInternalAdmin && !isVitest) {
    return {
      ok: false,
      status: 401,
      error: 'Per-user signed MCP token required — fetch your token via GET /api/mcp/token',
    }
  }

  const headerUserId = req.headers.get('X-User-Id')?.trim()
  if (!headerUserId) {
    return {
      ok: false,
      status: 400,
      error: 'X-User-Id header required — pass the OutreachAI user ID',
    }
  }

  return { ok: true, userId: headerUserId }
}

// Health check — no auth required
export async function GET() {
  return NextResponse.json({
    server: 'outreachai-mcp',
    version: '1.0.0',
    tools: ALL_TOOLS.map((t) => t.name),
    transport: 'streamable-http',
  })
}

export async function POST(req: NextRequest) {
  const authResult = resolveAuthenticatedUser(req)
  if (!authResult.ok) {
    return NextResponse.json({ error: authResult.error }, { status: authResult.status })
  }

  let body: JsonRpcRequest
  try {
    body = await req.json()
  } catch {
    return NextResponse.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } },
      { status: 400 }
    )
  }

  const response = await handleMcpRequest(body, ALL_TOOLS, authResult.userId)
  return NextResponse.json(response)
}
