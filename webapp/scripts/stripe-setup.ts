/**
 * One-time idempotent Stripe setup script for Booked outcome-based billing.
 * Creates/verifies the "Booked" product, 3 billing meters, and 3 metered prices
 * (looked up via `lookup_key`: booked_lead_researched, booked_positive_reply,
 * booked_meeting_verified).
 *
 * Usage (from webapp/ with STRIPE_SECRET_KEY in environment):
 *   npm run stripe:setup
 */

import { ensureBookedStripeCatalog } from '../lib/billing'

async function main() {
  console.log('Setting up Booked Stripe product, meters, and metered prices...')
  const { product, meters, prices } = await ensureBookedStripeCatalog()

  console.log(`Product: ${product.name} (${product.id})`)
  for (const [key, meter] of Object.entries(meters)) {
    const price = prices[key as keyof typeof prices]
    console.log(
      `  [${key}] meter=${meter.id} (${meter.event_name}) | price=${price.id} (${price.unit_amount} cents, lookup_key=${price.lookup_key})`,
    )
  }
  console.log('Done!')
}

main().catch((err) => {
  console.error('Stripe setup failed:', err)
  process.exit(1)
})
