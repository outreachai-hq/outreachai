/**
 * End-to-end Stripe Test Clock simulation for Booked:
 * Simulates 30 days of autonomous AI sales agent outcomes turning into an itemized
 * tiered outcome invoice with prepaid Credit Grant drawdown in seconds.
 *
 * Usage (from webapp/ with STRIPE_SECRET_KEY=sk_test_...):
 *   npm run stripe:simulate-month
 */

import crypto from 'crypto'
import {
  METER_SPECS,
  ensureBookedStripeCatalog,
  getStripe,
} from '../lib/billing'

const DAY_SECONDS = 24 * 60 * 60

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForClockReady(stripe: ReturnType<typeof getStripe>, clockId: string) {
  for (let i = 0; i < 90; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(clockId)
    if (c.status === 'ready') return c
    if (c.status === 'internal_failure') {
      throw new Error(`Test clock ${clockId} entered internal_failure`)
    }
    await sleep(2000)
  }
  throw new Error(`Timed out waiting for Test Clock ${clockId} to become ready`)
}

async function main() {
  const stripe = getStripe()
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (!key.startsWith('sk_test_')) {
    throw new Error('stripe:simulate-month requires a Test Mode secret key (sk_test_...)')
  }

  console.log('1. Ensuring Booked Stripe catalog (meters + graduated tiered prices)...')
  const { meters, prices } = await ensureBookedStripeCatalog(stripe)

  const startUnix = Math.floor(Date.now() / 1000)

  console.log('2. Creating Stripe Test Clock...')
  const clock = await stripe.testHelpers.testClocks.create({
    frozen_time: startUnix,
    name: `Booked 30-Day Agent Run (${new Date().toISOString().slice(0, 10)})`,
  })
  console.log(`   Test Clock: ${clock.id} (frozen at ${new Date(startUnix * 1000).toISOString()})`)

  console.log('3. Creating cross-border US Customer + Test Visa card + $100 Prepaid Credit Grant...')
  const customer = await stripe.customers.create({
    test_clock: clock.id,
    name: 'Acme Cloud Inc.',
    email: `demo+${clock.id.slice(-6)}@acmecloud.example`,
    address: {
      line1: '548 Market St',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94104',
      country: 'US',
    },
    metadata: { simulation: 'booked-30-day-demo' },
  })

  const pm = await stripe.paymentMethods.attach('pm_card_visa', {
    customer: customer.id,
  })
  await stripe.customers.update(customer.id, {
    invoice_settings: { default_payment_method: pm.id },
  })

  const creditGrant = await stripe.billing.creditGrants.create({
    customer: customer.id,
    name: 'Starter Top-Up ($100.00 Prepaid Agent Budget)',
    category: 'paid',
    amount: {
      type: 'monetary',
      monetary: { currency: 'usd', value: 10000 },
    },
    effective_at: startUnix,
    applicability_config: {
      scope: { price_type: 'metered' },
    },
  })
  console.log(`   Customer: ${customer.id} | Credit Grant: ${creditGrant.id} ($100.00 USD)`)

  console.log('4. Starting $0-base Graduated Tiered Metered Subscription...')
  const sub = await stripe.subscriptions.create({
    customer: customer.id,
    items: [
      { price: prices.lead_researched.id },
      { price: prices.positive_reply.id },
      { price: prices.meeting_verified.id },
    ],
    metadata: { app: 'outreachai-booked', simulation: 'true' },
  })

  const subFirstItem = sub.items.data[0]
  const periodEnd =
    (sub as unknown as { current_period_end?: number }).current_period_end ??
    (subFirstItem as unknown as { current_period_end?: number })?.current_period_end ??
    startUnix + 31 * DAY_SECONDS

  console.log(`   Subscription: ${sub.id} (period ends ${new Date(periodEnd * 1000).toISOString()})`)

  // Simulate 30 days of Booked outcomes crossing Tier 1 -> Tier 2 on leads researched:
  // - 1,250 leads researched: 1,000 * $0.05 ($50.00) + 250 * $0.04 ($10.00) = $60.00
  // - 22 positive replies:    22 * $2.00 = $44.00
  // - 4 verified meetings:    4 * $25.00 = $100.00
  // Gross outcomes = $204.00 | Less $100.00 Credit Grant = $104.00 net due
  // Advance Test Clock to Day 26 first so Stripe accepts meter events across Days 5–25
  // (Stripe validates meter event timestamps <= the customer's Test Clock frozen_time).
  const day26Unix = startUnix + 26 * DAY_SECONDS
  console.log('5. Advancing Test Clock to Day 26 and streaming 30 days of metered agent outcomes...')
  await stripe.testHelpers.testClocks.advance(clock.id, { frozen_time: day26Unix })
  await waitForClockReady(stripe, clock.id)

  const runBatchId = crypto.randomUUID().slice(0, 8)

  const eventPayloads = [
    {
      eventName: METER_SPECS.lead_researched.eventName,
      value: '650',
      timestamp: startUnix + 5 * DAY_SECONDS,
      id: `sim_${runBatchId}_leads_wk1`,
    },
    {
      eventName: METER_SPECS.lead_researched.eventName,
      value: '600',
      timestamp: startUnix + 18 * DAY_SECONDS,
      id: `sim_${runBatchId}_leads_wk3`,
    },
    {
      eventName: METER_SPECS.positive_reply.eventName,
      value: '22',
      timestamp: startUnix + 20 * DAY_SECONDS,
      id: `sim_${runBatchId}_replies`,
    },
    {
      eventName: METER_SPECS.meeting_verified.eventName,
      value: '4',
      timestamp: startUnix + 25 * DAY_SECONDS,
      id: `sim_${runBatchId}_meetings`,
    },
  ]

  for (const ev of eventPayloads) {
    await stripe.billing.meterEvents.create({
      event_name: ev.eventName,
      identifier: ev.id,
      timestamp: ev.timestamp,
      payload: {
        stripe_customer_id: customer.id,
        value: ev.value,
      },
    })
    console.log(`   -> Meter event ${ev.eventName}: +${ev.value}`)
  }

  // Wait for Stripe's asynchronous meter aggregation pipeline to ingest events before advancing clock
  console.log('6. Waiting for Stripe Billing Meter summary ingestion...')
  const summaryStart = Math.floor(startUnix / 60) * 60
  const summaryEnd = Math.ceil((startUnix + 29 * DAY_SECONDS) / 60) * 60
  for (let attempt = 0; attempt < 15; attempt++) {
    await sleep(2000)
    const summaries = await stripe.billing.meters.listEventSummaries(
      meters.lead_researched.id,
      {
        customer: customer.id,
        start_time: summaryStart,
        end_time: summaryEnd,
      },
    )
    const aggTotal = summaries.data.reduce((acc, s) => acc + s.aggregated_value, 0)
    if (aggTotal >= 1250) {
      console.log(`   Meter summary confirmed: ${aggTotal} researched leads aggregated!`)
      break
    }
  }

  const finalAdvanceTarget = periodEnd + 2 * 3600
  console.log(`7. Advancing Test Clock across month-end to ${new Date(finalAdvanceTarget * 1000).toISOString()}...`)
  await stripe.testHelpers.testClocks.advance(clock.id, {
    frozen_time: finalAdvanceTarget,
  })
  await waitForClockReady(stripe, clock.id)

  // Allow invoice finalization & credit grant application to settle
  await sleep(3000)

  const invoices = await stripe.invoices.list({
    customer: customer.id,
    limit: 5,
    expand: ['data.lines.data'],
  })

  const outcomeInvoice =
    invoices.data.find((inv) => (inv.subtotal ?? 0) > 0) ?? invoices.data[0]

  if (!outcomeInvoice) {
    throw new Error('No invoice generated after advancing Test Clock')
  }

  // Finalize draft invoice if still in draft state during clock grace period
  const finalized =
    outcomeInvoice.status === 'draft'
      ? await stripe.invoices.finalizeInvoice(outcomeInvoice.id, { expand: ['lines.data'] })
      : outcomeInvoice

  console.log('\n================ ITEMIZED BOOKED OUTCOME INVOICE ================')
  console.log(`Invoice ID:         ${finalized.id} (status: ${finalized.status})`)
  for (const line of finalized.lines.data) {
    console.log(
      `  • ${line.description ?? 'Line item'} | qty=${line.quantity ?? 0} | $${((line.amount ?? 0) / 100).toFixed(2)}`,
    )
  }
  const totalCreditsApplied = (
    (finalized as unknown as { total_pretax_credit_amounts?: Array<{ amount: number }> })
      .total_pretax_credit_amounts ?? []
  ).reduce((sum, c) => sum + c.amount, 0)

  console.log('-----------------------------------------------------------------')
  console.log(`Gross Outcomes:     $${((finalized.subtotal ?? 0) / 100).toFixed(2)}`)
  console.log(`Credit Grant Used: -$${(totalCreditsApplied / 100).toFixed(2)}`)
  console.log(`Amount Due / Paid:  $${((finalized.amount_due ?? 0) / 100).toFixed(2)}`)
  if (finalized.hosted_invoice_url) {
    console.log(`Hosted Invoice URL: ${finalized.hosted_invoice_url}`)
  }
  if (finalized.invoice_pdf) {
    console.log(`Invoice PDF:        ${finalized.invoice_pdf}`)
  }
  console.log('=================================================================')
}

main().catch((err) => {
  console.error('Simulation failed:', err)
  process.exit(1)
})
