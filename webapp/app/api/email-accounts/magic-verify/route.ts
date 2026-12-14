import { NextRequest, NextResponse } from 'next/server'
import { upsertVerifiedEmailAccount, verifyMagicEmailToken } from '@/lib/email/magicToken'

export async function GET(req: NextRequest) {
  const url = req.nextUrl ?? new URL(req.url)
  const token = url.searchParams.get('token') || ''
  const rawReturn = url.searchParams.get('returnTo') || '/onboarding'
  const safeReturn = rawReturn.startsWith('/') && !rawReturn.startsWith('//') ? rawReturn : '/onboarding'

  const payload = verifyMagicEmailToken(token)
  if (!payload) {
    return NextResponse.redirect(new URL('/settings?emailVerifyError=expired#email-accounts', url.origin))
  }

  await upsertVerifiedEmailAccount({
    userId: payload.userId,
    email: payload.email,
    name: payload.name,
  })

  const [basePath, hashPart] = safeReturn.split('#')
  const sep = basePath.includes('?') ? '&' : '?'
  const target = `${basePath}${sep}emailConnected=1${hashPart ? `#${hashPart}` : ''}`

  return NextResponse.redirect(new URL(target, url.origin))
}
