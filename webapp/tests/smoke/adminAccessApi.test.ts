import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
import { auth } from '@/lib/auth'
import { invalidateAccessGateCache } from '@/lib/accessControl'
import { GET as accessGet, POST as accessPost } from '@/app/api/admin/access/route'

const OWNER = 'owner@example.com'

function asUser(email: string | null) {
  vi.mocked(auth).mockResolvedValue(email ? ({ user: { id: 'u1', email } } as never) : null)
}
const post = (body: unknown) =>
  new NextRequest('https://outreachai.in/api/admin/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('POST/GET /api/admin/access — owner only', () => {
  beforeEach(() => {
    process.env.SUPER_ADMIN_EMAIL = OWNER
    invalidateAccessGateCache()
    vi.clearAllMocks()
    vi.mocked(prisma.accessControl.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.accessControl.upsert).mockResolvedValue({} as never)
  })
  afterEach(() => {
    delete process.env.SUPER_ADMIN_EMAIL
  })

  it('401 when signed out', async () => {
    asUser(null)
    expect((await accessGet(new NextRequest('https://x/api/admin/access'))).status).toBe(401)
    expect((await accessPost(post({ action: 'revoke_all' }))).status).toBe(401)
  })

  it('403 for a signed-in non-owner (even a staff admin)', async () => {
    asUser('staff@example.com')
    expect((await accessGet(new NextRequest('https://x/api/admin/access'))).status).toBe(403)
    const res = await accessPost(post({ action: 'revoke_all' }))
    expect(res.status).toBe(403)
    expect(prisma.accessControl.upsert).not.toHaveBeenCalled()
  })

  it('owner can revoke all, which writes lockdown + epoch', async () => {
    asUser(OWNER)
    const res = await accessPost(post({ action: 'revoke_all' }))
    expect(res.status).toBe(200)
    const call = vi.mocked(prisma.accessControl.upsert).mock.calls[0][0]
    expect(call.update.lockdown).toBe(true)
    expect(call.update.gateEpoch).toBeInstanceOf(Date)
  })

  it('owner can grant a specific user', async () => {
    asUser(OWNER)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u9' } as never)
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    const res = await accessPost(post({ action: 'grant', userId: 'u9' }))
    expect(res.status).toBe(200)
    expect(vi.mocked(prisma.user.update).mock.calls[0][0].data.accessGrantedAt).toBeInstanceOf(Date)
  })

  it('grant 404s for an unknown user', async () => {
    asUser(OWNER)
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null)
    expect((await accessPost(post({ action: 'grant', userId: 'nope' }))).status).toBe(404)
  })

  it('rejects an unknown action', async () => {
    asUser(OWNER)
    expect((await accessPost(post({ action: 'nuke' }))).status).toBe(400)
  })

  it('GET with users=1 lists users and whether each may sign in', async () => {
    asUser(OWNER)
    vi.mocked(prisma.accessControl.findUnique).mockResolvedValue({
      id: 'global',
      lockdown: true,
      gateEpoch: new Date(5000),
    } as never)
    invalidateAccessGateCache()
    vi.mocked(prisma.user.findMany).mockResolvedValue([
      { id: 'u1', email: OWNER, name: 'Owner', accessGrantedAt: null },
      { id: 'u2', email: 'granted@example.com', name: null, accessGrantedAt: new Date(6000) },
      { id: 'u3', email: 'blocked@example.com', name: null, accessGrantedAt: null },
    ] as never)
    const res = await accessGet(new NextRequest('https://x/api/admin/access?users=1'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.gate).toEqual({ lockdown: true, gateEpoch: 5000 })
    const byEmail = Object.fromEntries(json.users.map((u: { email: string; allowed: boolean; isOwner: boolean }) => [u.email, u]))
    expect(byEmail[OWNER].isOwner).toBe(true)
    expect(byEmail[OWNER].allowed).toBe(true)
    expect(byEmail['granted@example.com'].allowed).toBe(true)
    expect(byEmail['blocked@example.com'].allowed).toBe(false)
  })
})
