import Stripe from 'stripe'
import { prisma } from '../prisma'
import { cleanEnvSecret } from '../cleanEnvSecret'
import { BOOKED_ENTITLEMENTS } from './entitlements'

export const STRIPE_API_VERSION = '2026-05-27.dahlia' as const

/** Base Tier-1 outcome unit prices in USD cents. */
export const PRICE_CENTS = {
  lead_researched: 5,
  contact_unlocked: 150,
  positive_reply: 200,
  meeting_verified: 2500,
} as const

export type OutcomeType = keyof typeof PRICE_CENTS

export interface PriceTierSpec {
  upTo: number | 'inf'
  unitAmountCents: number
}

export const METER_SPECS: Record<
  OutcomeType,
  {
    displayName: string
    eventName: string
    lookupKey: string
    legacyLookupKey: string
    unitAmountCents: number
    tiers: readonly PriceTierSpec[]
  }
> = {
  lead_researched: {
    displayName: 'Lead Researched',
    eventName: 'booked_lead_researched',
    lookupKey: 'booked_lead_researched_tiered_v1',
    legacyLookupKey: 'booked_lead_researched',
    unitAmountCents: PRICE_CENTS.lead_researched,
    tiers: [
      { upTo: 1000, unitAmountCents: 5 },
      { upTo: 10000, unitAmountCents: 4 },
      { upTo: 'inf', unitAmountCents: 3 },
    ],
  },
  contact_unlocked: {
    displayName: 'Contact Escrow Unlock',
    eventName: 'booked_contact_unlocked',
    lookupKey: 'booked_contact_unlocked_tiered_v1',
    legacyLookupKey: 'booked_contact_unlocked',
    unitAmountCents: PRICE_CENTS.contact_unlocked,
    tiers: [
      { upTo: 100, unitAmountCents: 150 },
      { upTo: 500, unitAmountCents: 125 },
      { upTo: 'inf', unitAmountCents: 100 },
    ],
  },
  positive_reply: {
    displayName: 'Positive Reply',
    eventName: 'booked_positive_reply',
    lookupKey: 'booked_positive_reply_tiered_v1',
    legacyLookupKey: 'booked_positive_reply',
    unitAmountCents: PRICE_CENTS.positive_reply,
    tiers: [
      { upTo: 50, unitAmountCents: 200 },
      { upTo: 250, unitAmountCents: 175 },
      { upTo: 'inf', unitAmountCents: 150 },
    ],
  },
  meeting_verified: {
    displayName: 'Verified Meeting',
    eventName: 'booked_meeting_verified',
    lookupKey: 'booked_meeting_verified_tiered_v1',
    legacyLookupKey: 'booked_meeting_verified',
    unitAmountCents: PRICE_CENTS.meeting_verified,
    tiers: [
      { upTo: 10, unitAmountCents: 2500 },
      { upTo: 50, unitAmountCents: 2200 },
      { upTo: 'inf', unitAmountCents: 2000 },
    ],
  },
}

export const PRO_PLAN_LOOKUP_KEY = 'booked_pro_monthly_v1'
export const PRO_PLAN_USD_CENTS = 4900

/** Multi-currency regional pricing for cross-border Pro subscriptions (US, EU, UK, SEA, India). */
export const PRO_CURRENCY_OPTIONS: Record<string, { unit_amount: number; tax_behavior: 'exclusive' }> = {
  eur: { unit_amount: 4500, tax_behavior: 'exclusive' },
  gbp: { unit_amount: 3900, tax_behavior: 'exclusive' },
  sgd: { unit_amount: 6500, tax_behavior: 'exclusive' },
  inr: { unit_amount: 399900, tax_behavior: 'exclusive' },
}

/**
 * Returns the graduated unit price in USD cents for the (priorMonthlyCount + 1)-th
 * outcome of `type` within the current monthly billing cycle.
 */
export function getTierUnitCents(type: OutcomeType, priorMonthlyCount: number): number {
  const spec = METER_SPECS[type]
  const unitNumber = Math.max(1, Math.floor(priorMonthlyCount) + 1)
  for (const tier of spec.tiers) {
    if (tier.upTo === 'inf' || unitNumber <= tier.upTo) {
      return tier.unitAmountCents
    }
  }
  return spec.unitAmountCents
}

let cachedStripe: Stripe | null = null
let cachedKey: string | undefined
let cachedTaxActive: boolean | null = null
let cachedTaxCheckedKey: string | undefined

export function isStripeConfigured(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return Boolean(key && key !== 'sk_disabled')
}

export function isStripeTestMode(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return key.startsWith('sk_test_')
}

export function getStripePublishableKey(): string | null {
  const pk = cleanEnvSecret(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  return pk && pk !== 'pk_disabled' ? pk : null
}

export function getStripe(): Stripe {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  if (!key || key === 'sk_disabled') {
    throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)')
  }
  if (!cachedStripe || cachedKey !== key) {
    cachedStripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION })
    cachedKey = key
  }
  return cachedStripe
}

/**
 * Checks whether Stripe Tax (`automatic_tax`) is active on the connected Stripe account.
 * Accounts in regions where Stripe Tax is not yet supported (e.g. `IN` without US/EU tax
 * registration) gracefully fall back to Tax ID collection + Adaptive Pricing without 400s.
 */
export async function isAutomaticTaxActive(stripe: Stripe = getStripe()): Promise<boolean> {
  if (process.env.STRIPE_AUTOMATIC_TAX === 'false') return false
  if (process.env.STRIPE_AUTOMATIC_TAX === 'true') return true

  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  if (cachedTaxActive !== null && cachedTaxCheckedKey === key) {
    return cachedTaxActive
  }

  try {
    if (!stripe.tax?.settings?.retrieve) {
      cachedTaxActive = false
      cachedTaxCheckedKey = key
      return false
    }
    const settings = await stripe.tax.settings.retrieve()
    cachedTaxActive = settings.status === 'active'
  } catch {
    cachedTaxActive = false
  }
  cachedTaxCheckedKey = key
  return cachedTaxActive
}

/**
 * Ensures the complete Booked Stripe control plane exists (safe & idempotent):
 * 1. "Booked" Product + 3 Billing Meters + 3 Graduated Tiered Metered Prices
 * 2. Stripe Entitlements Features + "Booked Pro" Product + Multi-Currency Recurring Price
 * 3. Default Stripe Billing Alerts (usage thresholds)
 */
export async function ensureBookedStripeCatalog(stripe: Stripe = getStripe()) {
  const products = await stripe.products.list({ active: true, limit: 100 })
  let product = products.data.find(
    (p) => p.metadata?.app === 'outreachai-booked' || p.name === 'Booked',
  )
  if (!product) {
    product = await stripe.products.create({
      name: 'Booked',
      description: 'Outcome-based AI sales agent credits and usage metering',
      metadata: { app: 'outreachai-booked' },
    })
  }

  const existingMeters = await stripe.billing.meters.list({ limit: 100 })
  const meterByEvent = new Map(existingMeters.data.map((m) => [m.event_name, m]))

  const meters: Record<OutcomeType, Stripe.Billing.Meter> = {} as Record<
    OutcomeType,
    Stripe.Billing.Meter
  >

  for (const outcomeType of Object.keys(METER_SPECS) as OutcomeType[]) {
    const spec = METER_SPECS[outcomeType]
    let meter = meterByEvent.get(spec.eventName)
    if (!meter) {
      meter = await stripe.billing.meters.create({
        display_name: spec.displayName,
        event_name: spec.eventName,
        default_aggregation: { formula: 'sum' },
        customer_mapping: {
          type: 'by_id',
          event_payload_key: 'stripe_customer_id',
        },
        value_settings: {
          event_payload_key: 'value',
        },
      })
    } else if (meter.status === 'inactive') {
      meter = await stripe.billing.meters.reactivate(meter.id)
    }
    meters[outcomeType] = meter
  }

  const lookupKeys = (Object.keys(METER_SPECS) as OutcomeType[]).map(
    (k) => METER_SPECS[k].lookupKey,
  )
  const existingPrices = await stripe.prices.list({
    lookup_keys: lookupKeys,
    active: true,
    limit: 20,
    expand: ['data.tiers'],
  })
  const priceByLookup = new Map(
    existingPrices.data
      .filter((p) => p.lookup_key)
      .map((p) => [p.lookup_key!, p]),
  )

  const prices: Record<OutcomeType, Stripe.Price> = {} as Record<
    OutcomeType,
    Stripe.Price
  >

  for (const outcomeType of Object.keys(METER_SPECS) as OutcomeType[]) {
    const spec = METER_SPECS[outcomeType]
    let price = priceByLookup.get(spec.lookupKey)
    if (!price) {
      price = await stripe.prices.create({
        product: product.id,
        currency: 'usd',
        billing_scheme: 'tiered',
        tiers_mode: 'graduated',
        tiers: spec.tiers.map((t) => ({
          up_to: t.upTo,
          unit_amount: t.unitAmountCents,
        })),
        tax_behavior: 'exclusive',
        lookup_key: spec.lookupKey,
        transfer_lookup_key: true,
        recurring: {
          interval: 'month',
          usage_type: 'metered',
          meter: meters[outcomeType].id,
        },
        metadata: { outcomeType, app: 'outreachai-booked', pricingModel: 'tiered_graduated' },
      })
    }
    prices[outcomeType] = price
  }

  let proProduct: Stripe.Product | null = null
  let proPrice: Stripe.Price | null = null
  const entitlementFeatures: Record<string, Stripe.Entitlements.Feature> = {}

  if (stripe.entitlements?.features) {
    proProduct =
      products.data.find(
        (p) => p.metadata?.app === 'outreachai-booked-pro' || p.name === 'Booked Pro',
      ) ??
      (await stripe.products.create({
        name: 'Booked Pro',
        description: 'Autonomous Autopilot, 200 leads/day scale volume, and multi-ICP agents',
        metadata: { app: 'outreachai-booked-pro' },
      }))

    const existingFeatures = await stripe.entitlements.features.list({ limit: 100 })
    const featureByKey = new Map(existingFeatures.data.map((f) => [f.lookup_key, f]))

    const attachedFeatures = stripe.products.listFeatures
      ? await stripe.products.listFeatures(proProduct.id, { limit: 100 })
      : { data: [] }
    const attachedIds = new Set(attachedFeatures.data.map((af) => af.entitlement_feature.id))

    for (const ent of Object.values(BOOKED_ENTITLEMENTS)) {
      let feat = featureByKey.get(ent.lookupKey)
      if (!feat) {
        feat = await stripe.entitlements.features.create({
          name: ent.name,
          lookup_key: ent.lookupKey,
          metadata: { description: ent.description, app: 'outreachai-booked-pro' },
        })
      }
      entitlementFeatures[ent.lookupKey] = feat

      if (!attachedIds.has(feat.id) && stripe.products.createFeature) {
        await stripe.products.createFeature(proProduct.id, {
          entitlement_feature: feat.id,
        })
      }
    }

    const existingProPrices = await stripe.prices.list({
      lookup_keys: [PRO_PLAN_LOOKUP_KEY],
      active: true,
      limit: 5,
    })
    proPrice =
      existingProPrices.data[0] ??
      (await stripe.prices.create({
        product: proProduct.id,
        currency: 'usd',
        unit_amount: PRO_PLAN_USD_CENTS,
        tax_behavior: 'exclusive',
        currency_options: PRO_CURRENCY_OPTIONS,
        lookup_key: PRO_PLAN_LOOKUP_KEY,
        transfer_lookup_key: true,
        recurring: { interval: 'month' },
        metadata: { app: 'outreachai-booked-pro', plan: 'pro' },
      }))
  }

  const alerts: Stripe.Billing.Alert[] = []
  if (stripe.billing?.alerts) {
    const existingAlerts = await stripe.billing.alerts.list({ limit: 50 })
    const activeTitles = new Set(
      existingAlerts.data.filter((a) => a.status === 'active').map((a) => a.title),
    )

    const defaultSpecs: Array<{ title: string; meterId: string; gte: number }> = [
      {
        title: '[WARN] Booked Lead Research High Volume (800 leads/mo)',
        meterId: meters.lead_researched.id,
        gte: 800,
      },
      {
        title: '[WARN] Booked Verified Meetings Milestone (5 meetings/mo)',
        meterId: meters.meeting_verified.id,
        gte: 5,
      },
    ]

    for (const aSpec of defaultSpecs) {
      const existing = existingAlerts.data.find(
        (a) => a.status === 'active' && a.title === aSpec.title,
      )
      if (existing) {
        alerts.push(existing)
      } else if (!activeTitles.has(aSpec.title)) {
        const created = await stripe.billing.alerts.create({
          title: aSpec.title,
          alert_type: 'usage_threshold',
          usage_threshold: {
            meter: aSpec.meterId,
            gte: aSpec.gte,
            recurrence: 'one_time',
          },
        })
        alerts.push(created)
      }
    }
  }

  return { product, meters, prices, proProduct, proPrice, entitlementFeatures, alerts }
}

/**
 * Resolves the Booked Pro monthly recurring price ID (from env override or Stripe lookup_key).
 */
export async function resolveProPriceId(stripe: Stripe = getStripe()): Promise<string | null> {
  const envPrice = cleanEnvSecret(process.env.STRIPE_PRO_PRICE_ID)
  if (envPrice && envPrice !== 'price_disabled') {
    return envPrice
  }
  const found = await stripe.prices.list({
    lookup_keys: [PRO_PLAN_LOOKUP_KEY],
    active: true,
    limit: 1,
  })
  if (found.data[0]) return found.data[0].id

  const catalog = await ensureBookedStripeCatalog(stripe)
  return catalog.proPrice?.id ?? null
}

/**
 * Creates customer-scoped Stripe Billing Alerts (80% warning + 100% hard cap) mapped to the
 * customer's monthly budget on the Verified Meeting & Lead Research meters.
 */
export async function ensureCustomerBudgetAlerts(opts: {
  customerId: string
  monthlyBudgetCents: number
}) {
  if (!isStripeConfigured()) return []
  const stripe = getStripe()
  if (!stripe.billing?.alerts) return []

  const existingMeters = await stripe.billing.meters.list({ limit: 20 })
  const leadMeter = existingMeters.data.find(
    (m) => m.event_name === METER_SPECS.lead_researched.eventName && m.status === 'active',
  )
  const meetingMeter = existingMeters.data.find(
    (m) => m.event_name === METER_SPECS.meeting_verified.eventName && m.status === 'active',
  )
  if (!leadMeter && !meetingMeter) return []

  const existingAlerts = await stripe.billing.alerts.list({ limit: 50 })
  const warnTitle = `[WARN] Budget 80% (${opts.customerId})`
  const capTitle = `[CAP] Budget 100% (${opts.customerId})`
  const created: Stripe.Billing.Alert[] = []

  if (leadMeter && !existingAlerts.data.some((a) => a.status === 'active' && a.title === warnTitle)) {
    const warnLeads = Math.max(
      10,
      Math.floor((opts.monthlyBudgetCents * 0.8) / PRICE_CENTS.lead_researched),
    )
    created.push(
      await stripe.billing.alerts.create({
        title: warnTitle,
        alert_type: 'usage_threshold',
        usage_threshold: {
          meter: leadMeter.id,
          gte: warnLeads,
          recurrence: 'one_time',
          filters: [{ type: 'customer', customer: opts.customerId }],
        },
      }),
    )
  }

  if (meetingMeter && !existingAlerts.data.some((a) => a.status === 'active' && a.title === capTitle)) {
    const capMeetings = Math.max(
      1,
      Math.floor(opts.monthlyBudgetCents / PRICE_CENTS.meeting_verified),
    )
    created.push(
      await stripe.billing.alerts.create({
        title: capTitle,
        alert_type: 'usage_threshold',
        usage_threshold: {
          meter: meetingMeter.id,
          gte: capMeetings,
          recurrence: 'one_time',
          filters: [{ type: 'customer', customer: opts.customerId }],
        },
      }),
    )
  }

  return created
}

/**
 * Ensures a Stripe Customer Portal configuration exists so customers can update cards,
 * pay past-due invoices, download outcome invoices, and manage Pro subscriptions.
 */
export async function ensurePortalConfiguration(stripe: Stripe = getStripe()): Promise<string | undefined> {
  if (!stripe.billingPortal?.configurations) return undefined
  const existing = await stripe.billingPortal.configurations.list({ is_default: true, limit: 5 })
  if (existing.data[0]?.active) {
    return existing.data[0].id
  }

  const created = await stripe.billingPortal.configurations.create({
    business_profile: {
      headline: 'OutreachAI Booked — Outcome Billing, Credits & Pro Plans',
    },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: {
        enabled: true,
        allowed_updates: ['email', 'name', 'address', 'tax_id'],
      },
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
    },
  })
  return created.id
}

/** Finds or creates a Stripe Customer for the user and persists stripeCustomerId. */
export async function ensureCustomer(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, email: true, name: true, stripeCustomerId: true },
  })
  if (user.stripeCustomerId && !user.stripeCustomerId.startsWith('cus_sandbox_')) {
    return user.stripeCustomerId
  }

  const stripe = getStripe()
  const customer = await stripe.customers.create({
    email: user.email,
    name: user.name ?? undefined,
    metadata: { userId: user.id },
  })

  await prisma.user.update({
    where: { id: user.id },
    data: { stripeCustomerId: customer.id },
  })

  return customer.id
}

/**
 * Ensures the customer has a $0-base tiered metered subscription covering all 3
 * outcome prices so Stripe credit grants apply automatically against monthly usage.
 */
export async function ensureMeteredSubscription(
  userId: string,
): Promise<string | null> {
  const customerId = await ensureCustomer(userId)
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { stripeSubscriptionId: true },
  })
  if (user.stripeSubscriptionId && !user.stripeSubscriptionId.startsWith('sub_sandbox_')) {
    return user.stripeSubscriptionId
  }

  const stripe = getStripe()
  const tieredKeys = (Object.keys(METER_SPECS) as OutcomeType[]).map(
    (k) => METER_SPECS[k].lookupKey,
  )
  let priceList = await stripe.prices.list({
    lookup_keys: tieredKeys,
    active: true,
    limit: 10,
  })

  if (priceList.data.length === 0) {
    const legacyKeys = (Object.keys(METER_SPECS) as OutcomeType[]).map(
      (k) => METER_SPECS[k].legacyLookupKey,
    )
    priceList = await stripe.prices.list({
      lookup_keys: legacyKeys,
      active: true,
      limit: 10,
    })
  }

  if (priceList.data.length === 0) {
    console.warn(
      '[billing] Metered prices missing in Stripe; run scripts/stripe-setup.ts to create catalog.',
    )
    return null
  }

  const taxActive = await isAutomaticTaxActive(stripe)

  const sub = await stripe.subscriptions.create(
    {
      customer: customerId,
      items: priceList.data.map((p) => ({ price: p.id })),
      ...(taxActive ? { automatic_tax: { enabled: true } } : {}),
      metadata: { userId, app: 'outreachai-booked' },
    },
    { idempotencyKey: `sub_metered_${userId}` },
  )

  await prisma.user.update({
    where: { id: userId },
    data: { stripeSubscriptionId: sub.id },
  })

  return sub.id
}

export async function grantTopUpCredits(opts: {
  customerId: string
  sessionId: string
  amountCents: number
  userId: string
}) {
  const stripe = getStripe()
  return stripe.billing.creditGrants.create(
    {
      customer: opts.customerId,
      name: `Top-up ${opts.sessionId}`,
      category: 'paid',
      amount: {
        type: 'monetary',
        monetary: { currency: 'usd', value: opts.amountCents },
      },
      applicability_config: {
        scope: { price_type: 'metered' },
      },
      metadata: {
        userId: opts.userId,
        checkoutSessionId: opts.sessionId,
      },
    },
    { idempotencyKey: `grant_${opts.sessionId}` },
  )
}

export async function grantPromotionalRefundCredits(opts: {
  customerId: string
  outcomeId: string
  amountCents: number
}) {
  const stripe = getStripe()
  return stripe.billing.creditGrants.create(
    {
      customer: opts.customerId,
      name: `Outcome refund ${opts.outcomeId}`,
      category: 'promotional',
      amount: {
        type: 'monetary',
        monetary: { currency: 'usd', value: opts.amountCents },
      },
      applicability_config: {
        scope: { price_type: 'metered' },
      },
      metadata: { outcomeId: opts.outcomeId },
    },
    { idempotencyKey: `refund_grant_${opts.outcomeId}` },
  )
}
