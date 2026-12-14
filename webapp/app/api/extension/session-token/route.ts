import { NextRequest, NextResponse } from 'next/server'
import { SignJWT } from 'jose'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getJwtSecret } from '@/lib/jwtSecret'
import { ensureDemoUserProvisioned } from '@/lib/judgeSandbox'

const SESSION_COOKIE_NAMES = [
  'authjs.session-token',
  '__Secure-authjs.session-token',
  'next-auth.session-token',
  '__Secure-next-auth.session-token',
]

function hasNextAuthSessionCookie(req: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => {
    const direct = req.cookies.get(name)?.value
    if (direct && direct.trim()) return true
    const chunk0 = req.cookies.get(`${name}.0`)?.value
    return Boolean(chunk0 && chunk0.trim())
  })
}

async function issueExtensionSessionToken(req: NextRequest, allowDemoSandbox: boolean) {
  const hasCookie = hasNextAuthSessionCookie(req)
  if (!hasCookie && !allowDemoSandbox) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  }

  let userId: string | null = null
  if (hasCookie) {
    const session = await auth()
    userId = session?.user?.id ?? null
  } else if (allowDemoSandbox) {
    const demoUser = await ensureDemoUserProvisioned().catch(() => null)
    if (demoUser) {
      userId = demoUser.id
    } else {
      const session = await auth()
      userId = session?.user?.id ?? null
    }
  }

  if (!userId) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  }

  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 })
  }

  await prisma.user.update({
    where: { id: user.id },
    data: { extensionConnected: true, extensionConnectedAt: new Date() },
  })

  const existing = await prisma.linkedInAccount.count({ where: { userId: user.id } })
  if (existing === 0) {
    await prisma.linkedInAccount.create({
      data: {
        userId: user.id,
        name: user.name || user.email.split('@')[0],
        email: user.email,
        avatarColor: '#ef4444',
        isDefault: true,
      },
    })
  }

  const token = await new SignJWT({ sub: user.id, plan: user.plan })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime('30d')
    .sign(getJwtSecret())

  return NextResponse.json({
    token,
    userId: user.id,
    email: user.email,
    plan: user.plan,
  })
}

export async function GET(req: NextRequest) {
  return issueExtensionSessionToken(req, false)
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const allowDemoSandbox = Boolean(
    body &&
      typeof body === 'object' &&
      (body as { allowDemoSandbox?: unknown }).allowDemoSandbox === true,
  )
  return issueExtensionSessionToken(req, allowDemoSandbox)
}
