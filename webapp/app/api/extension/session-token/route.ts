import { NextResponse } from 'next/server'
import { SignJWT } from 'jose'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { getJwtSecret } from '@/lib/jwtSecret'

async function issueExtensionSessionToken() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const user = await prisma.user.findUnique({ where: { id: session.user.id } })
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

export async function GET() {
  return issueExtensionSessionToken()
}

export async function POST() {
  return issueExtensionSessionToken()
}
