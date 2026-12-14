import crypto from 'crypto'
import { prisma } from '@/lib/prisma'

export interface MagicEmailPayload {
  userId: string
  email: string
  name: string
  codeHash: string
  exp: number
}

function getSecret(): string {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.ENCRYPTION_KEY ||
    'outreachai-dev-magic-email-secret'
  return secret.trim()
}

export function hashMagicCode(code: string): string {
  return crypto.createHash('sha256').update(`${getSecret()}:${code.trim()}`).digest('hex')
}

export function createMagicEmailToken(opts: {
  userId: string
  email: string
  name: string
  code: string
  ttlMs?: number
}): string {
  const payload: MagicEmailPayload = {
    userId: opts.userId,
    email: opts.email.trim().toLowerCase(),
    name: opts.name.trim(),
    codeHash: hashMagicCode(opts.code),
    exp: Date.now() + (opts.ttlMs ?? 15 * 60 * 1000),
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyMagicEmailToken(token: string): MagicEmailPayload | null {
  if (!token || !token.includes('.')) return null
  const [encoded, sig] = token.split('.')
  if (!encoded || !sig) return null

  const expectedSig = crypto.createHmac('sha256', getSecret()).update(encoded).digest('base64url')
  const sigBuf = Buffer.from(sig)
  const expBuf = Buffer.from(expectedSig)
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as MagicEmailPayload
    if (!parsed?.userId || !parsed?.email || typeof parsed.exp !== 'number') return null
    if (Date.now() > parsed.exp) return null
    return parsed
  } catch {
    return null
  }
}

export async function upsertVerifiedEmailAccount(opts: {
  userId: string
  email: string
  name?: string | null
}) {
  const normEmail = opts.email.trim().toLowerCase()
  const existing = await prisma.emailAccount.findFirst({
    where: { userId: opts.userId, email: normEmail },
  })
  if (existing) {
    return existing
  }

  const count = await prisma.emailAccount.count({ where: { userId: opts.userId } })
  const fallbackName =
    opts.name?.trim() ||
    normEmail.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())

  return prisma.emailAccount.create({
    data: {
      userId: opts.userId,
      provider: 'resend',
      name: fallbackName,
      email: normEmail,
      isDefault: count === 0,
      dailyLimit: 50,
    },
  })
}
