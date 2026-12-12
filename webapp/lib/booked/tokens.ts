import crypto from 'crypto'

function getTokenSecret(): string {
  const secret =
    process.env.BOOKED_TOKEN_SECRET ||
    process.env.ENCRYPTION_KEY ||
    process.env.NEXTAUTH_SECRET ||
    ''
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('BOOKED_TOKEN_SECRET, ENCRYPTION_KEY, or NEXTAUTH_SECRET is required')
    }
    return 'dev-booked-token-secret'
  }
  return secret
}

function signPayload(data: string): string {
  return crypto.createHmac('sha256', getTokenSecret()).update(data).digest('base64url')
}

function verifySig(data: string, sig: string): boolean {
  const expected = signPayload(data)
  const a = Buffer.from(expected)
  const b = Buffer.from(sig)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Signed token for `/meet/{slug}?r={token}` so raw AgentRun IDs are never exposed
 * or guessable on public booking endpoints.
 */
export function createBookingRunToken(agentRunId: string): string {
  const encoded = Buffer.from(agentRunId, 'utf8').toString('base64url')
  return `${encoded}.${signPayload(`booking:${encoded}`)}`
}

export function verifyBookingRunToken(token: string | null | undefined): string | null {
  if (!token || !token.includes('.')) return null
  const [encoded, sig] = token.split('.', 2)
  if (!encoded || !sig || !verifySig(`booking:${encoded}`, sig)) return null
  try {
    return Buffer.from(encoded, 'base64url').toString('utf8') || null
  } catch {
    return null
  }
}

/**
 * Signed token for RFC 8058 one-click email unsubscribe links.
 */
export function createUnsubscribeToken(opts: {
  userId: string
  email: string
  agentRunId?: string | null
}): string {
  const payload = Buffer.from(
    JSON.stringify({
      u: opts.userId,
      e: opts.email.trim().toLowerCase(),
      r: opts.agentRunId ?? null,
    }),
    'utf8',
  ).toString('base64url')
  return `${payload}.${signPayload(`unsub:${payload}`)}`
}

export function verifyUnsubscribeToken(
  token: string | null | undefined,
): { userId: string; email: string; agentRunId: string | null } | null {
  if (!token || !token.includes('.')) return null
  const [payload, sig] = token.split('.', 2)
  if (!payload || !sig || !verifySig(`unsub:${payload}`, sig)) return null
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: string
      e?: string
      r?: string | null
    }
    if (!parsed?.u || !parsed?.e) return null
    return {
      userId: parsed.u,
      email: parsed.e.trim().toLowerCase(),
      agentRunId: parsed.r ?? null,
    }
  } catch {
    return null
  }
}
