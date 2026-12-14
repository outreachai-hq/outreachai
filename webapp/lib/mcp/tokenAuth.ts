import crypto from 'crypto'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'

export const MCP_USER_TOKEN_PREFIX = 'mcp_u1'
const DEFAULT_TTL_SECONDS = 90 * 24 * 3600 // 90 days

export interface McpUserTokenPayload {
  sub: string
  iat: number
  exp: number
}

export function getMcpSigningSecret(): string {
  return (
    cleanEnvSecret(
      process.env.MCP_AUTH_TOKEN ||
        process.env.AUTH_SECRET ||
        process.env.NEXTAUTH_SECRET ||
        'dev-mcp-secret',
    ) || 'dev-mcp-secret'
  )
}

function computeHmacBase64Url(signingInput: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(signingInput).digest('base64url')
}

export function safeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

/**
 * Mints a per-user HMAC-SHA256 signed MCP token (`mcp_u1.<base64url(payload)>.<base64url(hmac)>`)
 * so authenticated users never receive the raw server-wide `MCP_AUTH_TOKEN` and cannot spoof
 * another tenant's `X-User-Id` header.
 */
export function mintMcpUserToken(userId: string, ttlSeconds = DEFAULT_TTL_SECONDS): string {
  const cleanUserId = userId.trim()
  if (!cleanUserId) {
    throw new Error('userId is required to mint an MCP user token')
  }
  const nowSec = Math.floor(Date.now() / 1000)
  const payload: McpUserTokenPayload = {
    sub: cleanUserId,
    iat: nowSec,
    exp: nowSec + Math.max(1, Math.floor(ttlSeconds)),
  }
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signingInput = `${MCP_USER_TOKEN_PREFIX}.${payloadB64}`
  const hmacB64 = computeHmacBase64Url(signingInput, getMcpSigningSecret())
  return `${signingInput}.${hmacB64}`
}

/**
 * Verifies a `mcp_u1.<payload>.<hmac>` token's HMAC-SHA256 signature and expiration.
 * Returns the verified `{ sub, iat, exp }` payload or `null` if invalid/expired.
 */
export function verifyMcpUserToken(token: string | null | undefined): McpUserTokenPayload | null {
  if (!token || typeof token !== 'string') return null
  const trimmed = token.trim()
  if (!trimmed.startsWith(`${MCP_USER_TOKEN_PREFIX}.`)) return null

  const parts = trimmed.split('.')
  if (parts.length !== 3) return null
  const [prefix, payloadB64, sigB64] = parts
  if (prefix !== MCP_USER_TOKEN_PREFIX || !payloadB64 || !sigB64) return null

  const signingInput = `${prefix}.${payloadB64}`
  const expectedSig = computeHmacBase64Url(signingInput, getMcpSigningSecret())
  if (!safeEqualStrings(sigB64, expectedSig)) return null

  try {
    const rawJson = Buffer.from(payloadB64, 'base64url').toString('utf8')
    const parsed = JSON.parse(rawJson) as Partial<McpUserTokenPayload>
    if (typeof parsed?.sub !== 'string' || !parsed.sub.trim()) return null
    if (typeof parsed?.exp !== 'number' || !Number.isFinite(parsed.exp)) return null
    const nowSec = Math.floor(Date.now() / 1000)
    if (parsed.exp <= nowSec) return null
    return {
      sub: parsed.sub.trim(),
      iat: typeof parsed.iat === 'number' && Number.isFinite(parsed.iat) ? parsed.iat : 0,
      exp: parsed.exp,
    }
  } catch {
    return null
  }
}
