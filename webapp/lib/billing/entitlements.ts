import { prisma } from '../prisma'
import { getStripe, isStripeConfigured } from './stripe'

export const BOOKED_ENTITLEMENTS = {
  autopilot: {
    lookupKey: 'booked_pro_autopilot',
    name: 'Booked Autonomous Autopilot',
    description: 'Send AI-researched emails and objection replies without manual approval queue',
  },
  scale_volume: {
    lookupKey: 'booked_pro_scale_volume',
    name: 'Booked Scale Volume (200 leads/day)',
    description: 'Unlock up to 200 daily researched leads across sender pools (vs 50 on Free)',
  },
  unlimited_agents: {
    lookupKey: 'booked_pro_unlimited_agents',
    name: 'Booked Multi-ICP Agents',
    description: 'Run multiple concurrent ICP sales agents per workspace',
  },
} as const

export type EntitlementLookupKey =
  (typeof BOOKED_ENTITLEMENTS)[keyof typeof BOOKED_ENTITLEMENTS]['lookupKey']

export const ALL_PRO_ENTITLEMENT_KEYS: EntitlementLookupKey[] = Object.values(
  BOOKED_ENTITLEMENTS,
).map((e) => e.lookupKey)

// PAYMENTS OFF
// const PAID_PLANS = new Set(['pro', 'growth', 'scale'])

export function hasEntitlement(
  user: { plan?: string | null; activeEntitlements?: string[] | null } | null | undefined,
  lookupKey: EntitlementLookupKey,
): boolean {
  // PAYMENTS OFF: every Pro feature is open to everyone.
  void user
  void lookupKey
  return true
  // if (!user) return false
  // if (Array.isArray(user.activeEntitlements) && user.activeEntitlements.includes(lookupKey)) {
  //   return true
  // }
  // return Boolean(user.plan && PAID_PLANS.has(user.plan.toLowerCase()))
}

export function getMaxDailyLeadsForUser(
  user: { plan?: string | null; activeEntitlements?: string[] | null } | null | undefined,
): number {
  return hasEntitlement(user, BOOKED_ENTITLEMENTS.scale_volume.lookupKey) ? 200 : 50
}

/**
 * Pulls live active entitlements for a Stripe customer and persists them to PostgreSQL.
 */
export async function syncCustomerEntitlementsFromStripe(
  userId: string,
  customerId: string,
): Promise<string[]> {
  if (!isStripeConfigured()) return []
  const stripe = getStripe()
  const active = await stripe.entitlements.activeEntitlements.list({
    customer: customerId,
    limit: 50,
  })
  const keys = active.data.map((item) => item.lookup_key)
  await prisma.user.update({
    where: { id: userId },
    data: {
      activeEntitlements: keys,
      plan: keys.length > 0 ? 'pro' : 'free',
    },
  })
  return keys
}
