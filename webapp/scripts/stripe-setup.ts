/**
 * Idempotent Stripe Control Plane provisioning script for Booked.
 * Provisions/verifies:
 *   1. "Booked" product + 3 Billing Meters + 3 Graduated Tiered Metered Prices
 *   2. 3 Stripe Entitlements Features + "Booked Pro" product + Multi-currency Price (USD/EUR/GBP/SGD/INR)
 *   3. Default Stripe Billing Alerts (usage threshold alerts)
 *   4. Default Stripe Customer Portal Configuration
 *
 * Usage (from webapp/ with STRIPE_SECRET_KEY in environment):
 *   npm run stripe:setup
 */

import {
  ensureBookedStripeCatalog,
  ensurePortalConfiguration,
  getStripe,
  isAutomaticTaxActive,
} from '../lib/billing'

async function main() {
  const stripe = getStripe()
  console.log('Provisioning Booked Stripe Control Plane...')

  const {
    product,
    meters,
    prices,
    proProduct,
    proPrice,
    entitlementFeatures,
    alerts,
  } = await ensureBookedStripeCatalog(stripe)

  const portalConfigId = await ensurePortalConfiguration(stripe)
  const taxActive = await isAutomaticTaxActive(stripe)

  console.log(`\n1. Outcome Product: ${product.name} (${product.id})`)
  for (const [key, meter] of Object.entries(meters)) {
    const price = prices[key as keyof typeof prices]
    console.log(
      `   [${key}] meter=${meter.id} (${meter.event_name}) | tiered_price=${price.id} (lookup_key=${price.lookup_key})`,
    )
  }

  if (proProduct && proPrice) {
    console.log(`\n2. Pro Product: ${proProduct.name} (${proProduct.id})`)
    console.log(
      `   Pro Price: ${proPrice.id} ($${(proPrice.unit_amount ?? 0) / 100}/mo + multi-currency, lookup_key=${proPrice.lookup_key})`,
    )
    for (const [key, feat] of Object.entries(entitlementFeatures)) {
      console.log(`   Entitlement Feature [${key}]: ${feat.id} (${feat.name})`)
    }
  }

  console.log(`\n3. Billing Alerts active/created: ${alerts.length}`)
  for (const a of alerts) {
    console.log(`   Alert: ${a.id} — "${a.title}" (${a.status})`)
  }

  console.log(`\n4. Customer Portal Config: ${portalConfigId ?? 'n/a'}`)
  console.log(
    `5. Cross-Border Mode: Adaptive Pricing=enabled, Tax ID Collection=enabled, Stripe Automatic Tax=${taxActive ? 'active' : 'fallback (account country unsupported/inactive)'}`,
  )
  console.log('\nDone!')
}

main().catch((err) => {
  console.error('Stripe setup failed:', err)
  process.exit(1)
})
