import Stripe from 'stripe'
import { prisma } from '../prisma'
import { cleanEnvSecret } from '../cleanEnvSecret'

export const STRIPE_API_VERSION = '2026-05-27.dahlia' as const

export const PRICE_CENTS = {
  lead_researched: 5,
  positive_reply: 200,
  meeting_verified: 2500,
} as const

export type OutcomeType = keyof typeof PRICE_CENTS

export const METER_SPECS: Record<
  OutcomeType,
  {
    displayName: string
    eventName: string
    lookupKey: string
    unitAmountCents: number
  }
> = {
  lead_researched: {
    displayName: 'Lead Researched',
    eventName: 'booked_lead_researched',
    lookupKey: 'booked_lead_researched',
    unitAmountCents: PRICE_CENTS.lead_researched,
  },
  positive_reply: {
    displayName: 'Positive Reply',
    eventName: 'booked_positive_reply',
    lookupKey: 'booked_positive_reply',
    unitAmountCents: PRICE_CENTS.positive_reply,
  },
  meeting_verified: {
    displayName: 'Verified Meeting',
    eventName: 'booked_meeting_verified',
    lookupKey: 'booked_meeting_verified',
    unitAmountCents: PRICE_CENTS.meeting_verified,
  },
}

let cachedStripe: Stripe | null = null
let cachedKey: string | undefined

export function isStripeConfigured(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return Boolean(key && key !== 'sk_disabled')
}

export function isStripeTestMode(): boolean {
  const key = cleanEnvSecret(process.env.STRIPE_SECRET_KEY)
  return key.startsWith('sk_test_')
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
 * Ensures the Booked product, its 3 billing meters, and 3 metered monthly
 * prices (matched by lookup_key) exist in Stripe. Safe to run repeatedly.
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
        unit_amount: spec.unitAmountCents,
        lookup_key: spec.lookupKey,
        transfer_lookup_key: true,
        recurring: {
          interval: 'month',
          usage_type: 'metered',
          meter: meters[outcomeType].id,
        },
        metadata: { outcomeType, app: 'outreachai-booked' },
      })
    }
    prices[outcomeType] = price
  }

  return { product, meters, prices }
}

/** Finds or creates a Stripe Customer for the user and persists stripeCustomerId. */
export async function ensureCustomer(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, email: true, name: true, stripeCustomerId: true },
  })
  if (user.stripeCustomerId) return user.stripeCustomerId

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
 * Ensures the customer has a $0-base metered subscription covering all 3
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
  if (user.stripeSubscriptionId) return user.stripeSubscriptionId

  const stripe = getStripe()
  const lookupKeys = (Object.keys(METER_SPECS) as OutcomeType[]).map(
    (k) => METER_SPECS[k].lookupKey,
  )
  const priceList = await stripe.prices.list({
    lookup_keys: lookupKeys,
    active: true,
    limit: 10,
  })
  if (priceList.data.length === 0) {
    console.warn(
      '[billing] Metered prices missing in Stripe; run scripts/stripe-setup.ts to create catalog.',
    )
    return null
  }

  const sub = await stripe.subscriptions.create(
    {
      customer: customerId,
      items: priceList.data.map((p) => ({ price: p.id })),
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
