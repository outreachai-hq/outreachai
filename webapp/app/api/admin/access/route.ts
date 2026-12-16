import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import {
  getAccessOverview,
  grantUserAccess,
  isLoginAllowed,
  isSuperAdminEmail,
  revokeAllAndLock,
  unlockForEveryone,
} from '@/lib/accessControl'

/** Only the owner (SUPER_ADMIN_EMAIL) may read or operate the kill-switch. */
async function requireSuperAdmin() {
  const session = await auth()
  if (!session?.user?.id) return { ok: false as const, status: 401 as const }
  if (!isSuperAdminEmail(session.user.email)) return { ok: false as const, status: 403 as const }
  return { ok: true as const, email: session.user.email as string }
}

const USERS_PAGE = 50

// GET /api/admin/access            -> current gate + config state
// GET /api/admin/access?users=1&q= -> + a page of users with their access status
export async function GET(req: NextRequest) {
  const gate = await requireSuperAdmin()
  if (!gate.ok) {
    return NextResponse.json(
      { error: gate.status === 401 ? 'Unauthorized' : 'Forbidden' },
      { status: gate.status },
    )
  }

  const overview = await getAccessOverview()

  if (req.nextUrl.searchParams.get('users') !== '1') {
    return NextResponse.json(overview)
  }

  const q = req.nextUrl.searchParams.get('q')?.trim() ?? ''
  const users = await prisma.user.findMany({
    where: q
      ? {
          OR: [
            { email: { contains: q, mode: 'insensitive' } },
            { name: { contains: q, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: { createdAt: 'desc' },
    take: USERS_PAGE,
    select: { id: true, email: true, name: true, accessGrantedAt: true },
  })

  return NextResponse.json({
    ...overview,
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      accessGrantedAt: u.accessGrantedAt,
      isOwner: isSuperAdminEmail(u.email),
      allowed:
        isSuperAdminEmail(u.email) ||
        isLoginAllowed({ email: u.email, accessGrantedAt: u.accessGrantedAt, gate: overview.gate }).allowed,
    })),
  })
}

// POST /api/admin/access  { action: 'revoke_all' | 'unlock' | 'grant', userId? }
export async function POST(req: NextRequest) {
  const gate = await requireSuperAdmin()
  if (!gate.ok) {
    return NextResponse.json(
      { error: gate.status === 401 ? 'Unauthorized' : 'Forbidden' },
      { status: gate.status },
    )
  }

  const body = await req.json().catch(() => null)
  const action = body && typeof body === 'object' ? body.action : null

  switch (action) {
    case 'revoke_all':
      await revokeAllAndLock(gate.email)
      return NextResponse.json({ ok: true, ...(await getAccessOverview()) })

    case 'unlock':
      await unlockForEveryone(gate.email)
      return NextResponse.json({ ok: true, ...(await getAccessOverview()) })

    case 'grant': {
      const userId = typeof body.userId === 'string' ? body.userId : ''
      if (!userId) return NextResponse.json({ error: 'userId is required' }, { status: 400 })
      const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } })
      if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 })
      await grantUserAccess(userId)
      return NextResponse.json({ ok: true })
    }

    default:
      return NextResponse.json(
        { error: 'Unknown action. Use revoke_all, unlock or grant.' },
        { status: 400 },
      )
  }
}
