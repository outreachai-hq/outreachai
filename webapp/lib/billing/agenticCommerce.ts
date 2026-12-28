// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
export {}

// ===== ORIGINAL PAYMENT CODE =====
// import crypto from 'crypto'
// import type Stripe from 'stripe'
// import { prisma } from '../prisma'
// import { ensureDefaultPipelineForUser, upsertBookedDeal } from '../booked/meetings'
// import { recordTopUpFromCheckout } from './credits'
// import {
//   METER_SPECS,
//   type OutcomeType,
//   ensureBookedStripeCatalog,
//   ensureCustomer,
//   ensureMeteredSubscription,
//   getStripe,
//   grantTopUpCredits,
//   isStripeConfigured,
//   isStripeTestMode,
//   resolveProPriceId,
// } from './stripe'

// export interface StripeControlPlaneSnapshot {
//   stripeConnected: boolean
//   stripeTestMode: boolean
//   customerId: string | null
//   creditSummary: {
//     stripeAvailableCents: number
//     stripeLedgerCents: number
//     localWalletCents: number
//     sandboxCreditGrantCents?: number
//     sandboxSeedOffsetCents?: number
//     inSync: boolean
//     recentTransactions: Array<{
//       id: string
//       type: string
//       amountCents: number
//       createdUnix: number
//     }>
//   } | null
//   upcomingInvoice: {
//     subtotalCents: number
//     creditAppliedCents: number
//     amountDueCents: number
//     currency: string
//     periodEndUnix: number | null
//     lines: Array<{
//       description: string
//       quantity: number
//       amountCents: number
//     }>
//   } | null
//   proUpgradePreview: {
//     amountDueCents: number
//     currency: string
//   } | null
//   meterSummaries: Record<OutcomeType, number>
//   unitEconomics: {
//     outcomesBilledCents: number
//     estimatedAiComputeCents: number
//     grossMarginPercent: number
//   }
// }

// /**
//  * Fetches live Stripe Billing control-plane telemetry directly from Stripe APIs:
//  * 1. `billing.creditBalanceSummaries.retrieve` + `creditBalanceTransactions.list`
//  * 2. `invoices.createPreview` (upcoming metered outcome invoice + Pro proration preview)
//  * 3. `billing.meters.listEventSummaries` (aggregated current-month usage per meter)
//  * 4. Unit-economics gross margin (metered outcome value vs estimated AI compute cost)
//  */
// export async function getLiveStripeControlPlaneInspector(
//   userId: string,
// ): Promise<StripeControlPlaneSnapshot> {
//   const [user, outcomeAgg, agentEventCount] = await Promise.all([
//     prisma.user.findUnique({
//       where: { id: userId },
//       select: {
//         creditBalanceCents: true,
//         stripeCustomerId: true,
//         stripeSubscriptionId: true,
//         stripeProSubscriptionId: true,
//       },
//     }),
//     prisma.outcome.aggregate({
//       where: { userId, status: 'charged' },
//       _sum: { amountCents: true },
//     }),
//     prisma.agentEvent.count({
//       where: { agentRun: { agent: { userId } } },
//     }),
//   ])

//   const outcomesBilledCents = outcomeAgg._sum?.amountCents ?? 0
//   // Typical Claude/GPT/Exa cost per step event is ~0.3 cents
//   const estimatedAiComputeCents = Math.max(0, Math.round(agentEventCount * 0.3))
//   const grossMarginPercent =
//     outcomesBilledCents > 0
//       ? Math.max(
//           0,
//           Math.min(
//             99.5,
//             Math.round(((outcomesBilledCents - estimatedAiComputeCents) / outcomesBilledCents) * 1000) /
//               10,
//           ),
//         )
//       : 100

//   const emptyMeters: Record<OutcomeType, number> = {
//     lead_researched: 0,
//     contact_unlocked: 0,
//     positive_reply: 0,
//     meeting_verified: 0,
//   }

//   if (!isStripeConfigured() || !user?.stripeCustomerId) {
//     return {
//       stripeConnected: isStripeConfigured(),
//       stripeTestMode: isStripeTestMode(),
//       customerId: user?.stripeCustomerId ?? null,
//       creditSummary: null,
//       upcomingInvoice: null,
//       proUpgradePreview: null,
//       meterSummaries: emptyMeters,
//       unitEconomics: {
//         outcomesBilledCents,
//         estimatedAiComputeCents,
//         grossMarginPercent,
//       },
//     }
//   }

//   const stripe = getStripe()
//   const customerId = user.stripeCustomerId

//   // 1. Credit Balance Summary + Recent Credit Balance Transactions
//   let creditSummary: StripeControlPlaneSnapshot['creditSummary'] = null
//   try {
//     const [summary, txns] = await Promise.all([
//       stripe.billing.creditBalanceSummaries.retrieve({
//         customer: customerId,
//         filter: {
//           type: 'applicability_scope',
//           applicability_scope: { price_type: 'metered' },
//         },
//       }),
//       stripe.billing.creditBalanceTransactions
//         ? stripe.billing.creditBalanceTransactions.list({ customer: customerId, limit: 5 })
//         : Promise.resolve({ data: [] as Stripe.Billing.CreditBalanceTransaction[] }),
//     ])

//     const usdBalance = summary.balances.find(
//       (b) => (b.available_balance.monetary?.currency ?? 'usd').toLowerCase() === 'usd',
//     ) ?? summary.balances[0]

//     const stripeAvailableCents = usdBalance?.available_balance.monetary?.value ?? 0
//     const stripeLedgerCents = usdBalance?.ledger_balance.monetary?.value ?? 0

//     const topupRows =
//       (await prisma.creditLedger
//         ?.findMany({
//           where: { userId, kind: 'topup', amountCents: { gt: 0 } },
//           select: {
//             amountCents: true,
//             balanceAfterCents: true,
//             stripeCreditGrantId: true,
//           },
//           orderBy: { createdAt: 'asc' },
//         })
//         .catch(() => null)) ?? []

//     let stripeBackedGrantsCents = 0
//     let sandboxCreditGrantCents = 0
//     const seenSandboxSignature = new Set<string>()
//     for (const row of topupRows) {
//       const isLiveStripeGrant =
//         Boolean(row.stripeCreditGrantId) &&
//         !String(row.stripeCreditGrantId).startsWith('credgr_sandbox_')
//       if (isLiveStripeGrant) {
//         stripeBackedGrantsCents += row.amountCents
//       } else {
//         const sig = `${row.amountCents}:${row.balanceAfterCents}`
//         if (!seenSandboxSignature.has(sig)) {
//           seenSandboxSignature.add(sig)
//           sandboxCreditGrantCents += row.amountCents
//         }
//       }
//     }

//     const inSync =
//       Math.abs(stripeAvailableCents - user.creditBalanceCents) <= 2500 ||
//       (topupRows.length > 0 &&
//         Math.abs(stripeAvailableCents - stripeBackedGrantsCents) <= 2500)
//     const sandboxSeedOffsetCents =
//       sandboxCreditGrantCents > 0 ? user.creditBalanceCents - stripeAvailableCents : 0

//     creditSummary = {
//       stripeAvailableCents,
//       stripeLedgerCents,
//       localWalletCents: user.creditBalanceCents,
//       ...(sandboxCreditGrantCents > 0
//         ? { sandboxCreditGrantCents, sandboxSeedOffsetCents }
//         : {}),
//       inSync,
//       recentTransactions: txns.data.map((t) => ({
//         id: t.id,
//         type: t.type ?? 'credit',
//         amountCents:
//           t.credit?.amount?.monetary?.value ??
//           -(t.debit?.amount?.monetary?.value ?? 0),
//         createdUnix: t.created,
//       })),
//     }
//   } catch (err) {
//     console.warn('[stripe/inspector] creditBalanceSummaries error:', err)
//   }

//   // 2. Upcoming Metered Subscription Invoice Preview (`invoices.createPreview`)
//   let upcomingInvoice: StripeControlPlaneSnapshot['upcomingInvoice'] = null
//   if (user.stripeSubscriptionId && stripe.invoices?.createPreview) {
//     try {
//       const preview = await stripe.invoices.createPreview({
//         customer: customerId,
//         subscription: user.stripeSubscriptionId,
//       })
//       const creditAppliedCents = (
//         (preview as unknown as { total_pretax_credit_amounts?: Array<{ amount: number }> })
//           .total_pretax_credit_amounts ?? []
//       ).reduce((acc, c) => acc + c.amount, 0)

//       upcomingInvoice = {
//         subtotalCents: preview.subtotal ?? 0,
//         creditAppliedCents,
//         amountDueCents: preview.amount_due ?? 0,
//         currency: preview.currency ?? 'usd',
//         periodEndUnix: preview.period_end ?? null,
//         lines: (preview.lines?.data ?? []).map((l) => ({
//           description: l.description ?? 'Metered outcome tier',
//           quantity: l.quantity ?? 0,
//           amountCents: l.amount ?? 0,
//         })),
//       }
//     } catch {
//       // Subscription ID may be mock/expired in local dev
//     }
//   }

//   // 3. Pro Upgrade Proration Preview (`invoices.createPreview`)
//   let proUpgradePreview: StripeControlPlaneSnapshot['proUpgradePreview'] = null
//   if (!user.stripeProSubscriptionId && stripe.invoices?.createPreview) {
//     try {
//       const proPriceId = await resolveProPriceId(stripe)
//       if (proPriceId) {
//         const preview = await stripe.invoices.createPreview({
//           customer: customerId,
//           subscription_details: {
//             items: [{ price: proPriceId, quantity: 1 }],
//           },
//         })
//         proUpgradePreview = {
//           amountDueCents: preview.amount_due ?? 4900,
//           currency: preview.currency ?? 'usd',
//         }
//       }
//     } catch {
//       // Non-fatal
//     }
//   }

//   // 4. Current-month Stripe Billing Meter Event Summaries (`meters.listEventSummaries`)
//   const meterSummaries: Record<OutcomeType, number> = { ...emptyMeters }
//   if (stripe.billing?.meters?.list && stripe.billing?.meters?.listEventSummaries) {
//     try {
//       const now = new Date()
//       const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
//       const startTime = Math.floor(monthStart.getTime() / 1000 / 60) * 60
//       const endTime = Math.ceil(Date.now() / 1000 / 60) * 60

//       const metersList = await stripe.billing.meters.list({ limit: 20 })
//       await Promise.all(
//         (Object.keys(METER_SPECS) as OutcomeType[]).map(async (type) => {
//           const meter = metersList.data.find(
//             (m) => m.event_name === METER_SPECS[type].eventName && m.status === 'active',
//           )
//           if (!meter || endTime <= startTime) return
//           const summaries = await stripe.billing.meters.listEventSummaries(meter.id, {
//             customer: customerId,
//             start_time: startTime,
//             end_time: endTime,
//           })
//           meterSummaries[type] = summaries.data.reduce((sum, s) => sum + s.aggregated_value, 0)
//         }),
//       )
//     } catch {
//       // Non-fatal
//     }
//   }

//   return {
//     stripeConnected: true,
//     stripeTestMode: isStripeTestMode(),
//     customerId,
//     creditSummary,
//     upcomingInvoice,
//     proUpgradePreview,
//     meterSummaries,
//     unitEconomics: {
//       outcomesBilledCents,
//       estimatedAiComputeCents,
//       grossMarginPercent,
//     },
//   }
// }

// /**
//  * Closed-Loop Agentic Commerce:
//  * Generates a live Stripe Payment Link (`buy.stripe.com/...`) + optional finalized B2B Stripe Quote
//  * for a prospect run or CRM Deal. When paid, `/api/stripe/webhook` automatically marks the CRM Deal
//  * as `Closed Won`!
//  */
// export async function createDealPaymentLinkAndQuote(opts: {
//   userId: string
//   runId?: string | null
//   dealId?: string | null
//   title?: string | null
//   amountCents: number
//   currency?: string
//   createQuote?: boolean
// }) {
//   if (!Number.isInteger(opts.amountCents) || opts.amountCents < 100) {
//     throw new Error('amountCents must be at least 100 ($1.00)')
//   }

//   const currency = ['usd', 'eur', 'gbp', 'sgd', 'inr'].includes(
//     (opts.currency ?? 'usd').toLowerCase(),
//   )
//     ? (opts.currency ?? 'usd').toLowerCase()
//     : 'usd'

//   let leadName = 'Enterprise Prospect'
//   let company: string | null = null
//   let prospectEmail: string | null = null
//   let existingDealId = opts.dealId ?? null

//   if (opts.runId) {
//     const run = await prisma.agentRun.findFirst({
//       where: { id: opts.runId, agent: { userId: opts.userId } },
//       include: {
//         lead: {
//           select: { firstName: true, lastName: true, company: true, email: true },
//         },
//       },
//     })
//     if (!run) {
//       throw new Error('Agent run not found')
//     }
//     leadName = `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim() || leadName
//     company = run.lead.company
//     prospectEmail = run.lead.email
//     existingDealId = existingDealId ?? run.dealId
//   }

//   const dealTitle =
//     opts.title?.trim() ||
//     (company ? `${company} — Annual Agreement` : `${leadName} — Starter Agreement`)

//   const dealId = await upsertBookedDeal({
//     userId: opts.userId,
//     leadName,
//     company,
//     existingDealId,
//     targetStagePattern: /proposal|quote|meeting\s*held|meeting\s*booked/i,
//     fallbackStageName: 'Proposal Sent',
//     activityTitle: `Generated Stripe Payment Link (${(opts.amountCents / 100).toFixed(2)} ${currency.toUpperCase()})`,
//   })

//   await prisma.deal
//     .update({
//       where: { id: dealId },
//       data: {
//         value: opts.amountCents / 100,
//         currency: currency.toUpperCase(),
//         probability: 85,
//       },
//     })
//     .catch(() => {})

//   if (opts.runId) {
//     await prisma.agentRun
//       .update({
//         where: { id: opts.runId },
//         data: { dealId },
//       })
//       .catch(() => {})
//   }

//   const stripe = getStripe()
//   const dealProduct = await stripe.products.create({
//     name: dealTitle,
//     description: `Prepared by OutReachAI Booked Agent for ${leadName}${company ? ` (${company})` : ''}`,
//     metadata: {
//       app: 'outreachai-booked-deal',
//       userId: opts.userId,
//       dealId,
//       ...(opts.runId ? { agentRunId: opts.runId } : {}),
//     },
//   })

//   const dealPrice = await stripe.prices.create({
//     product: dealProduct.id,
//     currency,
//     unit_amount: opts.amountCents,
//     tax_behavior: 'exclusive',
//   })

//   const paymentLink = await stripe.paymentLinks.create({
//     line_items: [{ price: dealPrice.id, quantity: 1 }],
//     tax_id_collection: { enabled: true },
//     billing_address_collection: 'required',
//     metadata: {
//       kind: 'booked_deal_payment',
//       userId: opts.userId,
//       dealId,
//       ...(opts.runId ? { agentRunId: opts.runId } : {}),
//     },
//   })

//   let quoteId: string | null = null
//   let quoteStatus: string | null = null
//   if (opts.createQuote && stripe.quotes?.create) {
//     try {
//       const prospectCustomer = await stripe.customers.create({
//         name: company ? `${leadName} (${company})` : leadName,
//         ...(prospectEmail ? { email: prospectEmail } : {}),
//         metadata: { prospectOfUserId: opts.userId, dealId },
//       })
//       const draftQuote = await stripe.quotes.create({
//         customer: prospectCustomer.id,
//         line_items: [{ price: dealPrice.id, quantity: 1 }],
//         description: dealTitle,
//         metadata: {
//           kind: 'booked_deal_payment',
//           userId: opts.userId,
//           dealId,
//         },
//       })
//       const finalized = stripe.quotes.finalizeQuote
//         ? await stripe.quotes.finalizeQuote(draftQuote.id)
//         : draftQuote
//       quoteId = finalized.id
//       quoteStatus = finalized.status
//     } catch (qErr) {
//       console.warn('[stripe/deal-link] non-fatal quote creation:', qErr)
//     }
//   }

//   if (opts.runId) {
//     await prisma.agentEvent
//       .create({
//         data: {
//           agentRunId: opts.runId,
//           type: 'deal_payment_link_created',
//           payload: {
//             dealId,
//             paymentLinkId: paymentLink.id,
//             paymentLinkUrl: paymentLink.url,
//             quoteId,
//             amountCents: opts.amountCents,
//             currency,
//           },
//         },
//       })
//       .catch(() => {})
//   }

//   return {
//     dealId,
//     paymentLinkId: paymentLink.id,
//     url: paymentLink.url,
//     amountCents: opts.amountCents,
//     currency,
//     quoteId,
//     quoteStatus,
//   }
// }

// /**
//  * Marks a CRM Deal as `Closed Won` when a prospect completes payment via a Booked Stripe Payment Link.
//  */
// export async function markDealWonFromStripePayment(opts: {
//   userId: string
//   dealId: string
//   agentRunId?: string | null
//   amountTotalCents?: number | null
//   currency?: string | null
//   sessionId: string
// }) {
//   const pipeline = await ensureDefaultPipelineForUser(opts.userId)
//   const wonStage =
//     pipeline.stages.find((s) => s.type === 'won' || /closed\s*won/i.test(s.name)) ??
//     pipeline.stages[pipeline.stages.length - 1]

//   const updated = await prisma.deal.update({
//     where: { id: opts.dealId },
//     data: {
//       status: 'won',
//       probability: 100,
//       wonAt: new Date(),
//       ...(wonStage ? { stageId: wonStage.id } : {}),
//       ...(typeof opts.amountTotalCents === 'number' && opts.amountTotalCents > 0
//         ? { value: opts.amountTotalCents / 100 }
//         : {}),
//       ...(opts.currency ? { currency: opts.currency.toUpperCase() } : {}),
//     },
//   })

//   await prisma.dealActivity
//     .create({
//       data: {
//         dealId: updated.id,
//         userId: opts.userId,
//         type: 'deal_won',
//         title: `Closed Won via Stripe Payment Link (${opts.sessionId})`,
//       },
//     })
//     .catch(() => {})

//   if (opts.agentRunId) {
//     await prisma.agentEvent
//       .create({
//         data: {
//           agentRunId: opts.agentRunId,
//           type: 'deal_won_paid',
//           payload: {
//             dealId: updated.id,
//             stripeCheckoutSessionId: opts.sessionId,
//             amountTotalCents: opts.amountTotalCents ?? null,
//             currency: opts.currency ?? 'usd',
//           },
//         },
//       })
//       .catch(() => {})
//   }

//   return updated
// }

// /**
//  * Off-session Auto-Recharge Wallet (`stripe.paymentIntents.create({ off_session: true, confirm: true })`):
//  * Triggered when `billing.alert.triggered` (`[WARN]`) fires and `STRIPE_AUTO_RECHARGE_CENTS` is enabled.
//  */
// export async function triggerAutoRechargeIfConfigured(opts: {
//   userId: string
//   customerId: string
//   alertId: string
// }) {
//   const rechargeCents = Number(process.env.STRIPE_AUTO_RECHARGE_CENTS || 0)
//   if (!Number.isInteger(rechargeCents) || rechargeCents < 500 || !isStripeConfigured()) {
//     return { triggered: false as const }
//   }

//   const stripe = getStripe()
//   const customer = await stripe.customers.retrieve(opts.customerId)
//   if (customer.deleted) return { triggered: false as const }

//   const defaultPm = customer.invoice_settings?.default_payment_method
//   const pmId = typeof defaultPm === 'string' ? defaultPm : defaultPm?.id
//   if (!pmId) return { triggered: false as const, reason: 'no_default_payment_method' as const }

//   await ensureMeteredSubscription(opts.userId).catch(() => null)

//   const pi = await stripe.paymentIntents.create(
//     {
//       amount: rechargeCents,
//       currency: 'usd',
//       customer: opts.customerId,
//       payment_method: pmId,
//       off_session: true,
//       confirm: true,
//       description: `Booked Autonomous Wallet Auto-Recharge (${opts.alertId})`,
//       metadata: { userId: opts.userId, kind: 'booked_auto_recharge', alertId: opts.alertId },
//     },
//     { idempotencyKey: `autorecharge_${opts.alertId}` },
//   )

//   if (pi.status !== 'succeeded') {
//     return { triggered: false as const, reason: pi.status }
//   }

//   const grant = await grantTopUpCredits({
//     customerId: opts.customerId,
//     sessionId: pi.id,
//     amountCents: rechargeCents,
//     userId: opts.userId,
//   })

//   await recordTopUpFromCheckout({
//     userId: opts.userId,
//     sessionId: pi.id,
//     amountCents: rechargeCents,
//     creditGrantId: grant.id,
//   })

//   return {
//     triggered: true as const,
//     paymentIntentId: pi.id,
//     creditGrantId: grant.id,
//     amountCents: rechargeCents,
//   }
// }

// function sleep(ms: number) {
//   return new Promise((r) => setTimeout(r, ms))
// }

// /**
//  * Interactive 30-Day Stripe Test Clock Simulator (invokable from UI in Test Mode!).
//  */
// export async function runInteractiveTestClockSimulation(opts?: {
//   leadsCount?: number
//   repliesCount?: number
//   meetingsCount?: number
//   prepaidCreditCents?: number
// }) {
//   if (!isStripeTestMode()) {
//     throw new Error('Interactive Test Clock simulation is only available in Stripe Test Mode')
//   }

//   const stripe = getStripe()
//   const DAY_SECONDS = 24 * 60 * 60
//   const leadsCount = Math.min(5000, Math.max(10, opts?.leadsCount ?? 1250))
//   const repliesCount = Math.min(500, Math.max(1, opts?.repliesCount ?? 22))
//   const meetingsCount = Math.min(100, Math.max(1, opts?.meetingsCount ?? 4))
//   const prepaidCreditCents = Math.min(100000, Math.max(1000, opts?.prepaidCreditCents ?? 10000))

//   const { meters, prices } = await ensureBookedStripeCatalog(stripe)
//   const startUnix = Math.floor(Date.now() / 1000)

//   const clock = await stripe.testHelpers.testClocks.create({
//     frozen_time: startUnix,
//     name: `Booked Interactive UI Demo (${new Date().toISOString().slice(0, 16)})`,
//   })

//   const waitReady = async () => {
//     for (let i = 0; i < 90; i++) {
//       const c = await stripe.testHelpers.testClocks.retrieve(clock.id)
//       if (c.status === 'ready') return c
//       if (c.status === 'internal_failure') {
//         throw new Error(`Test Clock ${clock.id} entered internal_failure`)
//       }
//       await sleep(2000)
//     }
//     throw new Error('Timed out waiting for Stripe Test Clock to advance')
//   }

//   const customer = await stripe.customers.create({
//     test_clock: clock.id,
//     name: 'Acme Cloud Inc. (Judge Demo)',
//     email: `judge+${clock.id.slice(-6)}@acmecloud.example`,
//     address: {
//       line1: '548 Market St',
//       city: 'San Francisco',
//       state: 'CA',
//       postal_code: '94104',
//       country: 'US',
//     },
//   })

//   const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer: customer.id })
//   await stripe.customers.update(customer.id, {
//     invoice_settings: { default_payment_method: pm.id },
//   })

//   const grant = await stripe.billing.creditGrants.create({
//     customer: customer.id,
//     name: `Prepaid Agent Budget ($${(prepaidCreditCents / 100).toFixed(2)})`,
//     category: 'paid',
//     amount: {
//       type: 'monetary',
//       monetary: { currency: 'usd', value: prepaidCreditCents },
//     },
//     effective_at: startUnix,
//     applicability_config: { scope: { price_type: 'metered' } },
//   })

//   const sub = await stripe.subscriptions.create({
//     customer: customer.id,
//     items: [
//       { price: prices.lead_researched.id },
//       { price: prices.positive_reply.id },
//       { price: prices.meeting_verified.id },
//     ],
//   })

//   const periodEnd =
//     (sub as unknown as { current_period_end?: number }).current_period_end ??
//     (sub.items.data[0] as unknown as { current_period_end?: number })?.current_period_end ??
//     startUnix + 31 * DAY_SECONDS

//   // Step 1: Advance to Day 26 and emit metered outcomes
//   await stripe.testHelpers.testClocks.advance(clock.id, {
//     frozen_time: startUnix + 26 * DAY_SECONDS,
//   })
//   await waitReady()

//   const batch = crypto.randomUUID().slice(0, 8)
//   await stripe.billing.meterEvents.create({
//     event_name: METER_SPECS.lead_researched.eventName,
//     identifier: `ui_${batch}_leads`,
//     timestamp: startUnix + 12 * DAY_SECONDS,
//     payload: { stripe_customer_id: customer.id, value: String(leadsCount) },
//   })
//   await stripe.billing.meterEvents.create({
//     event_name: METER_SPECS.positive_reply.eventName,
//     identifier: `ui_${batch}_replies`,
//     timestamp: startUnix + 18 * DAY_SECONDS,
//     payload: { stripe_customer_id: customer.id, value: String(repliesCount) },
//   })
//   await stripe.billing.meterEvents.create({
//     event_name: METER_SPECS.meeting_verified.eventName,
//     identifier: `ui_${batch}_meetings`,
//     timestamp: startUnix + 24 * DAY_SECONDS,
//     payload: { stripe_customer_id: customer.id, value: String(meetingsCount) },
//   })

//   // Wait for Stripe meter summary ingestion
//   const summaryStart = Math.floor(startUnix / 60) * 60
//   const summaryEnd = Math.ceil((startUnix + 27 * DAY_SECONDS) / 60) * 60
//   for (let i = 0; i < 15; i++) {
//     await sleep(2000)
//     const summaries = await stripe.billing.meters.listEventSummaries(meters.lead_researched.id, {
//       customer: customer.id,
//       start_time: summaryStart,
//       end_time: summaryEnd,
//     })
//     const agg = summaries.data.reduce((s, row) => s + row.aggregated_value, 0)
//     if (agg >= leadsCount) break
//   }

//   // Step 2: Advance past month-end to generate & pay itemized invoice
//   await stripe.testHelpers.testClocks.advance(clock.id, {
//     frozen_time: periodEnd + 2 * 3600,
//   })
//   await waitReady()
//   await sleep(2500)

//   const invList = await stripe.invoices.list({
//     customer: customer.id,
//     limit: 5,
//     expand: ['data.lines.data'],
//   })
//   const rawInv = invList.data.find((i) => (i.subtotal ?? 0) > 0) ?? invList.data[0]
//   if (!rawInv) throw new Error('No invoice generated for Test Clock customer')

//   const finalized =
//     rawInv.status === 'draft'
//       ? await stripe.invoices.finalizeInvoice(rawInv.id, { expand: ['lines.data'] })
//       : rawInv

//   const creditAppliedCents = (
//     (finalized as unknown as { total_pretax_credit_amounts?: Array<{ amount: number }> })
//       .total_pretax_credit_amounts ?? []
//   ).reduce((s, c) => s + c.amount, 0)

//   return {
//     clockId: clock.id,
//     customerId: customer.id,
//     creditGrantId: grant.id,
//     invoiceId: finalized.id,
//     invoiceNumber: finalized.number,
//     status: finalized.status,
//     subtotalCents: finalized.subtotal ?? 0,
//     creditAppliedCents,
//     amountPaidCents: finalized.amount_due ?? 0,
//     hostedInvoiceUrl: finalized.hosted_invoice_url ?? null,
//     invoicePdf: finalized.invoice_pdf ?? null,
//     lines: finalized.lines.data.map((l) => ({
//       description: l.description ?? 'Outcome line',
//       quantity: l.quantity ?? 0,
//       amountCents: l.amount ?? 0,
//     })),
//   }
// }
