import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

function normalizeLinkedInProfileUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/$/, '')
  if (/^(www\.)?linkedin\.com\//i.test(trimmed)) {
    return `https://${trimmed.replace(/^www\./i, 'www.').replace(/\/$/, '')}`
  }
  const slug = trimmed.replace(/^@/, '').replace(/^in\//i, '').replace(/\//g, '').trim()
  return slug ? `https://www.linkedin.com/in/${slug}` : null
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const accounts = await prisma.linkedInAccount.findMany({
    where: { userId: session.user.id },
    orderBy: [{ isDefault: 'desc' }, { connectedAt: 'desc' }],
  })
  return NextResponse.json({ accounts })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null
  const profileUrl = normalizeLinkedInProfileUrl(body.profileUrl)
  const avatarColor = typeof body.avatarColor === 'string' ? body.avatarColor : '#0A66C2'

  if (!name) return NextResponse.json({ error: 'Name is required' }, { status: 400 })
  if (!profileUrl) {
    return NextResponse.json(
      { error: 'Enter your LinkedIn profile URL or username (e.g. linkedin.com/in/your-name)' },
      { status: 400 },
    )
  }

  const count = await prisma.linkedInAccount.count({ where: { userId: session.user.id } })

  const account = await prisma.linkedInAccount.create({
    data: {
      userId: session.user.id,
      name,
      email,
      profileUrl,
      avatarColor,
      isDefault: count === 0,
    },
  })
  return NextResponse.json({ account }, { status: 201 })
}

export async function DELETE(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await req.json()
  await prisma.linkedInAccount.deleteMany({ where: { id, userId: session.user.id } })
  return NextResponse.json({ ok: true })
}
