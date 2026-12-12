/**
 * Idempotent Stripe Catalog Setup for Booked Outcome Billing (Phase 1)
 *
 * Creates or verifies:
 * - Product: "Booked"
 * - 3 Billing Meters (sum aggregation):
 *   1. booked_lead_researched ($0.05 = 5¢)
 *   2. booked_positive_reply  ($2.00 = 200¢)
 *   3. booked_meeting_verified ($25.00 = 2500¢)
 * - 3 Metered Monthly Prices matched by lookup_key
 *
 * Usage (from webapp/):
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/stripe-setup.ts
 */

import { ensureBookedStripeCatalog, isStripeConfigured } from '../lib/billing/stripe'

async function main() {
  if (!isStripeConfigured()) {
    console.error('Error: STRIPE_SECRET_KEY is not configured in environment.')
    process.exit(1)
  }

  console.log('[stripe-setup] Syncing Booked product, meters, and metered prices...')
  const { product, meters, prices } = await ensureBookedStripeCatalog()

  console.log(`✔ Product: ${product.name} (${product.id})`)
  for (const [key, meter] of Object.entries(meters)) {
    const price = prices[key as keyof typeof prices]
    console.log(
      `✔ ${key}: meter=${meter.id} (${meter.event_name}) | price=${price.id} (${price.unit_amount}¢, lookup_key=${price.lookup_key})`,
    )
  }
  console.log('[stripe-setup] Complete.')
}

main().catch((err) => {
  console.error('[stripe-setup] Failed:', err)
  process.exit(1)
})
