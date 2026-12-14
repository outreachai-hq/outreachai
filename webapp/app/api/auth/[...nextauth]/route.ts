import { NextRequest, NextResponse } from 'next/server'
import { handlers } from '@/lib/auth'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'
import { getPublicJudgeSandboxSession } from '@/lib/judgeSandbox'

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
  if (req.nextUrl.pathname.endsWith('/api/auth/session')) {
    const res = await handlers.GET(req)
    const data = await res
      .clone()
      .json()
      .catch(() => null)
    if (!data?.user?.id) {
      const judgeSession = await getPublicJudgeSandboxSession()
      if (judgeSession) {
        return NextResponse.json(judgeSession)
      }
    }
    return res
  }
  return handlers.GET(req)
}

export async function POST(req: NextRequest) {
  return handlers.POST(req)
}
