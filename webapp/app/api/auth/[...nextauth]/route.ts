import { NextRequest } from 'next/server'
import { handlers } from '@/lib/auth'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'

// Sanitize NEXTAUTH_URL / AUTH_URL once on cold start so trailing newlines or
// accidental localhost values in production never break Auth.js URL rewriting.
for (const key of ['NEXTAUTH_URL', 'AUTH_URL'] as const) {
  const cleaned = cleanEnvSecret(process.env[key])
  if (!cleaned) {
    delete process.env[key]
    continue
  }
  if (
    process.env.NODE_ENV === 'production' &&
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(cleaned)
  ) {
    delete process.env[key]
    continue
  }
  process.env[key] = cleaned.replace(/\/$/, '')
}

export async function GET(req: NextRequest) {
  return handlers.GET(req)
}

export async function POST(req: NextRequest) {
  return handlers.POST(req)
}
