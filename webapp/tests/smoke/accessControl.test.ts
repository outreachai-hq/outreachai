import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  INACTIVE_GATE,
  getAccessGate,
  grantUserAccess,
  invalidateAccessGateCache,
  isLoginAllowed,
  isSessionAllowed,
  isSuperAdminEmail,
  revokeAllAndLock,
  unlockForEveryone,
} from '@/lib/accessControl'

const OWNER = 'owner@example.com'
const USER = 'user@example.com'

describe('owner kill-switch: pure decision logic', () => {
  beforeEach(() => {
    process.env.SUPER_ADMIN_EMAIL = OWNER
    invalidateAccessGateCache()
    vi.clearAllMocks()
  })
  afterEach(() => {
    delete process.env.SUPER_ADMIN_EMAIL
  })

  it('recognises the owner by SUPER_ADMIN_EMAIL (case/space-insensitive)', () => {
    expect(isSuperAdminEmail('  OWNER@example.com ')).toBe(true)
    expect(isSuperAdminEmail(USER)).toBe(false)
    expect(isSuperAdminEmail(null)).toBe(false)
  })

  it('keeps everyone signed in while the gate has never been revoked', () => {
    expect(isSessionAllowed({ email: USER, loginAt: 1000, gate: INACTIVE_GATE })).toBe(true)
  })

  it('signs out sessions older than the last revoke, but never the owner', () => {
    const gate = { lockdown: true, gateEpoch: 5000 }
    expect(isSessionAllowed({ email: USER, loginAt: 4999, gate })).toBe(false) // before revoke
    expect(isSessionAllowed({ email: USER, loginAt: 5000, gate })).toBe(true) // re-logged in after
    expect(isSessionAllowed({ email: USER, loginAt: undefined, gate })).toBe(false) // legacy token
    expect(isSessionAllowed({ email: OWNER, loginAt: 1, gate })).toBe(true) // owner exempt
  })

  it('allows login for everyone when not locked down', () => {
    expect(isLoginAllowed({ email: USER, accessGrantedAt: null, gate: INACTIVE_GATE }).allowed).toBe(true)
  })

  it('under lockdown only owner-granted (>= gateEpoch) users may sign in', () => {
    const gate = { lockdown: true, gateEpoch: 5000 }
    expect(isLoginAllowed({ email: USER, accessGrantedAt: null, gate }).allowed).toBe(false)
    expect(isLoginAllowed({ email: USER, accessGrantedAt: new Date(4000), gate }).allowed).toBe(false) // granted before revoke
    expect(isLoginAllowed({ email: USER, accessGrantedAt: new Date(6000), gate }).allowed).toBe(true) // granted after
    expect(isLoginAllowed({ email: OWNER, accessGrantedAt: null, gate }).allowed).toBe(true) // owner always
  })
})

describe('owner kill-switch: cached gate + mutations', () => {
  beforeEach(() => {
    process.env.SUPER_ADMIN_EMAIL = OWNER
    invalidateAccessGateCache()
    vi.clearAllMocks()
  })
  afterEach(() => {
    delete process.env.SUPER_ADMIN_EMAIL
  })

  it('is dormant (never touches the DB) when no owner is configured', async () => {
    delete process.env.SUPER_ADMIN_EMAIL
    invalidateAccessGateCache()
    const gate = await getAccessGate()
    expect(gate).toEqual(INACTIVE_GATE)
    expect(prisma.accessControl.findUnique).not.toHaveBeenCalled()
  })

  it('reads the gate from the DB and caches the result', async () => {
    vi.mocked(prisma.accessControl.findUnique).mockResolvedValue({
      id: 'global',
      lockdown: true,
      gateEpoch: new Date(5000),
    } as never)
    const a = await getAccessGate()
    const b = await getAccessGate()
    expect(a).toEqual({ lockdown: true, gateEpoch: 5000 })
    expect(b).toEqual(a)
    expect(prisma.accessControl.findUnique).toHaveBeenCalledTimes(1) // cached
  })

  it('fails OPEN when the gate read throws, so a DB error never locks everyone out', async () => {
    vi.mocked(prisma.accessControl.findUnique).mockRejectedValue(new Error('db down'))
    expect(await getAccessGate()).toEqual(INACTIVE_GATE)
  })

  it('revoke_all writes lockdown + a fresh epoch and clears the cache', async () => {
    vi.mocked(prisma.accessControl.upsert).mockResolvedValue({} as never)
    await revokeAllAndLock(OWNER)
    const call = vi.mocked(prisma.accessControl.upsert).mock.calls[0][0]
    expect(call.update.lockdown).toBe(true)
    expect(call.update.gateEpoch).toBeInstanceOf(Date)
    expect(call.update.updatedByEmail).toBe(OWNER)
  })

  it('unlock turns lockdown off without changing the epoch', async () => {
    vi.mocked(prisma.accessControl.upsert).mockResolvedValue({} as never)
    await unlockForEveryone(OWNER)
    const call = vi.mocked(prisma.accessControl.upsert).mock.calls[0][0]
    expect(call.update.lockdown).toBe(false)
    expect(call.update.gateEpoch).toBeUndefined()
  })

  it('grant stamps the user accessGrantedAt to now', async () => {
    vi.mocked(prisma.user.update).mockResolvedValue({} as never)
    await grantUserAccess('user_1')
    const call = vi.mocked(prisma.user.update).mock.calls[0][0]
    expect(call.where).toEqual({ id: 'user_1' })
    expect(call.data.accessGrantedAt).toBeInstanceOf(Date)
  })
})
