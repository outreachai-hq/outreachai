import type { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { checkRateLimit } from '@/lib/rateLimit'
import { isStripeConfigured, isStripeTestMode } from './stripe'

export const PUBLIC_JUDGE_DEMO_EMAIL = 'public-hackathon-judge@outreachai.demo'

/**
 * Resolves the authenticated session user ID, or — when `publicDemo` is explicitly
 * requested from `/stripe-demo` and Stripe is NOT using a live `sk_live_...` key —
 * provisions an isolated sandbox `User` so hackathon judges can test every feature
 * on `/stripe-demo` without creating an account or logging in.
 */
export async function resolveSessionOrPublicDemoUserId(
  req?: NextRequest | Request | null,
  publicDemoRequested = false,
): Promise<string | null> {
  const session = await auth()
  if (session?.user?.id) {
    return session.user.id
  }

  if (!publicDemoRequested) {
    return null
  }

  // Never allow unauthenticated judge sandbox mutations if a live (`sk_live_`) Stripe key is active.
  if (isStripeConfigured() && !isStripeTestMode()) {
    return null
  }

  const forwarded =
    req?.headers?.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req?.headers?.get('x-real-ip') ||
    'anon'
  const rl = checkRateLimit(`public-judge-demo:${forwarded}`, 50, 60_000)
  if (!rl.allowed) {
    return null
  }

  const existing = await prisma.user.findUnique({
    where: { email: PUBLIC_JUDGE_DEMO_EMAIL },
    select: { id: true },
  })
  if (existing) {
    return existing.id
  }

  try {
    const created = await prisma.user.create({
      data: {
        email: PUBLIC_JUDGE_DEMO_EMAIL,
        name: 'Stripe Hackathon Judge (Public Sandbox)',
        plan: 'pro',
        creditBalanceCents: 5000,
        bookedEnabled: true,
        onboardingCompleted: true,
      },
      select: { id: true },
    })
    return created.id
  } catch {
    const raced = await prisma.user.findUnique({
      where: { email: PUBLIC_JUDGE_DEMO_EMAIL },
      select: { id: true },
    })
    return raced?.id ?? null
  }
}
