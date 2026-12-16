/**
 * Owner kill-switch — a super-admin-only access gate over the whole app.
 *
 * The owner (SUPER_ADMIN_EMAIL) can, in one click:
 *   1. log every signed-in user out immediately ("revoke all"), and
 *   2. require their explicit approval before anyone signs back in (lockdown).
 *
 * How it works with stateless JWT sessions:
 *   - A global `gateEpoch` timestamp is bumped to now() on "revoke all". Every
 *     JWT is stamped with its `loginAt`; any session with `loginAt < gateEpoch`
 *     is treated as logged out on the next request.
 *   - Under `lockdown`, a user may sign in again only once the owner grants them,
 *     which sets `User.accessGrantedAt = now()` (i.e. >= gateEpoch).
 *   - The owner (super admin) is never affected, so they cannot lock themselves out.
 *
 * Safety: every read here fails OPEN (gate inactive → normal NextAuth applies) so a
 * database hiccup can never lock the whole product out. The destructive effect only
 * ever comes from an owner action writing `gateEpoch`.
 */
import { prisma } from '@/lib/prisma'

export interface AccessGate {
  lockdown: boolean
  gateEpoch: number | null // epoch ms, or null when never revoked
}

export const INACTIVE_GATE: AccessGate = { lockdown: false, gateEpoch: null }

/** Owner account(s). Separate from ADMIN_EMAILS so the owner can lock out staff too. */
export function getSuperAdminEmails(): string[] {
  return (process.env.SUPER_ADMIN_EMAIL ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return getSuperAdminEmails().includes(email.trim().toLowerCase())
}

/** True when the kill-switch is usable at all (owner configured). */
export function isKillSwitchConfigured(): boolean {
  return getSuperAdminEmails().length > 0
}

// ── Pure decision logic (unit-tested; no I/O) ───────────────────────────────

/**
 * Is an existing session still valid? The owner is always allowed. Everyone else
 * is logged out when their login predates the latest "revoke all".
 */
export function isSessionAllowed(opts: {
  email: string | null | undefined
  loginAt: number | null | undefined
  gate: AccessGate
}): boolean {
  if (isSuperAdminEmail(opts.email)) return true
  if (!opts.gate.gateEpoch) return true // never revoked
  const loginAt = typeof opts.loginAt === 'number' ? opts.loginAt : 0
  return loginAt >= opts.gate.gateEpoch
}

/**
 * May this user sign in right now? Under lockdown, only owner-granted users
 * (granted at or after the current gateEpoch) may; the owner always may.
 */
export function isLoginAllowed(opts: {
  email: string | null | undefined
  accessGrantedAt: Date | number | null | undefined
  gate: AccessGate
}): { allowed: boolean; reason: 'ok' | 'locked_out' } {
  if (isSuperAdminEmail(opts.email)) return { allowed: true, reason: 'ok' }
  if (!opts.gate.lockdown) return { allowed: true, reason: 'ok' }
  const grantedAt =
    opts.accessGrantedAt == null
      ? null
      : opts.accessGrantedAt instanceof Date
        ? opts.accessGrantedAt.getTime()
        : opts.accessGrantedAt
  const epoch = opts.gate.gateEpoch ?? 0
  if (grantedAt != null && grantedAt >= epoch) return { allowed: true, reason: 'ok' }
  return { allowed: false, reason: 'locked_out' }
}

// ── Cached gate read (hot path: auth() on every request) ────────────────────

let gateCache: { value: AccessGate; at: number } | null = null
// Short TTL so a "revoke all" propagates within a few seconds even across separate
// serverless instances (whose in-process caches invalidateAccessGateCache can't reach).
const GATE_TTL_MS = 3_000

/** Clears the in-process cache so an owner action takes effect at once in this instance. */
export function invalidateAccessGateCache(): void {
  gateCache = null
}

async function readGateFromDb(): Promise<AccessGate> {
  const row = await prisma.accessControl.findUnique({ where: { id: 'global' } })
  if (!row) return INACTIVE_GATE
  return {
    lockdown: Boolean(row.lockdown),
    gateEpoch: row.gateEpoch ? new Date(row.gateEpoch).getTime() : null,
  }
}

/** The global gate, cached ~15s. Fails OPEN (inactive) on any error. */
export async function getAccessGate(): Promise<AccessGate> {
  if (!isKillSwitchConfigured()) return INACTIVE_GATE
  const now = Date.now()
  if (gateCache && now - gateCache.at < GATE_TTL_MS) return gateCache.value
  try {
    const value = await readGateFromDb()
    gateCache = { value, at: now }
    return value
  } catch (err) {
    console.error('[accessControl] gate read failed — failing open:', err)
    return INACTIVE_GATE
  }
}

// ── Owner actions (write) ───────────────────────────────────────────────────

async function upsertGate(data: {
  lockdown?: boolean
  gateEpoch?: Date | null
  updatedByEmail: string
}): Promise<void> {
  await prisma.accessControl.upsert({
    where: { id: 'global' },
    create: { id: 'global', lockdown: data.lockdown ?? false, gateEpoch: data.gateEpoch ?? null, updatedByEmail: data.updatedByEmail },
    update: {
      ...(data.lockdown !== undefined ? { lockdown: data.lockdown } : {}),
      ...(data.gateEpoch !== undefined ? { gateEpoch: data.gateEpoch } : {}),
      updatedByEmail: data.updatedByEmail,
    },
  })
  invalidateAccessGateCache()
}

/** Log everyone out now and require owner approval before anyone signs back in. */
export async function revokeAllAndLock(byEmail: string): Promise<void> {
  await upsertGate({ lockdown: true, gateEpoch: new Date(), updatedByEmail: byEmail })
}

/** Re-open the app to everyone (existing users still sign in once more). */
export async function unlockForEveryone(byEmail: string): Promise<void> {
  await upsertGate({ lockdown: false, updatedByEmail: byEmail })
}

/** Allow one user to sign in again under the current lockdown. */
export async function grantUserAccess(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { accessGrantedAt: new Date() } })
}

/** Current gate plus whether each user may sign in under it, for the owner UI. */
export async function getAccessOverview(): Promise<{
  gate: AccessGate
  configured: boolean
}> {
  return { gate: await getAccessGate(), configured: isKillSwitchConfigured() }
}
