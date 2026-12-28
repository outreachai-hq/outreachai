// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { paymentsOffResponse } from '@/lib/billing/paymentsOff'

export async function GET() {
  return paymentsOffResponse()
}

export async function POST() {
  return paymentsOffResponse()
}

// ===== ORIGINAL PAYMENT CODE =====
// import { NextRequest, NextResponse } from 'next/server'
// import { prisma } from '@/lib/prisma'
// import { checkRateLimit } from '@/lib/rateLimit'
// import {
//   ALL_PRO_ENTITLEMENT_KEYS,
//   BILLING_ALERT_CAP_REASON,
//   BOOKED_ENTITLEMENTS,
//   METER_SPECS,
//   PAYMENT_FAILED_PAUSE_REASON,
//   PUBLIC_JUDGE_DEMO_EMAIL,
//   PRO_CURRENCY_OPTIONS,
//   type OutcomeType,
//   chargeOutcome,
//   createV2MeterEventStreamSession,
//   ensureBookedStripeCatalog,
//   ensureCustomer,
//   ensureCustomerBudgetAlerts,
//   ensureMeteredSubscription,
//   getLiveStripeControlPlaneInspector,
//   getStripe,
//   getStripePublishableKey,
//   grantTopUpCredits,
//   isStripeConfigured,
//   isStripeTestMode,
//   markDealWonFromStripePayment,
//   recordTopUpFromCheckout,
//   resolveProPriceId,
//   resolveSessionOrPublicDemoUserId,
//   resumeAgentsAfterPaymentRecovery,
//   syncCustomerEntitlementsFromStripe,
//   syncPendingMeterEvents,
//   triggerAutoRechargeIfConfigured,
// } from '@/lib/billing'
// import { billingTools } from '@/lib/mcp/tools/billing'

// export const runtime = 'nodejs'
// export const maxDuration = 60

// async function ensureDemoAgentAndList(userId: string) {
//   let list = await prisma.leadList.findFirst({
//     where: { userId },
//     orderBy: { createdAt: 'desc' },
//   })
//   if (!list) {
//     list = await prisma.leadList.create({
//       data: { userId, name: 'Booked Demo Prospects' },
//     })
//   }

//   let agent = await prisma.bookedAgent.findFirst({
//     where: { userId },
//     orderBy: { createdAt: 'desc' },
//   })
//   if (!agent) {
//     agent = await prisma.bookedAgent.create({
//       data: {
//         userId,
//         name: 'Global Enterprise AI Sales Agent',
//         targetRole: 'VP Payments / Head of Revenue',
//         targetRegion: 'US, EU & Singapore',
//         targetKeywords: ['fintech', 'saas', 'payments'],
//         mode: 'autopilot',
//         dailyNewLeads: 150,
//         monthlyBudgetCents: 25000,
//         offerBrief: 'Autonomous outbound prospecting and verified meeting booking.',
//         status: 'running',
//         lastTickAt: new Date(),
//       },
//     })
//   }

//   return { list, agent }
// }

// async function ensureTestDefaultCard(customerId: string): Promise<string | null> {
//   if (!isStripeTestMode()) return null
//   const stripe = getStripe()
//   const customer = await stripe.customers.retrieve(customerId)
//   if ('deleted' in customer && customer.deleted) return null

//   const needsAddress = !customer.address?.country
//   const existingDefault = customer.invoice_settings?.default_payment_method
//   if (existingDefault) {
//     if (needsAddress) {
//       await stripe.customers.update(customerId, {
//         name: customer.name || 'Aarav Sharma (FinStack Global)',
//         address: {
//           line1: '100 Robinson Road',
//           city: 'Singapore',
//           postal_code: '068901',
//           country: 'SG',
//         },
//       })
//     }
//     return typeof existingDefault === 'string' ? existingDefault : existingDefault.id
//   }

//   const pm = await stripe.paymentMethods.attach('pm_card_visa', { customer: customerId })
//   await stripe.customers.update(customerId, {
//     name: customer.name || 'Aarav Sharma (FinStack Global)',
//     ...(needsAddress
//       ? {
//           address: {
//             line1: '100 Robinson Road',
//             city: 'Singapore',
//             postal_code: '068901',
//             country: 'SG',
//           },
//         }
//       : {}),
//     invoice_settings: { default_payment_method: pm.id },
//   })
//   return pm.id
// }

// export async function GET(req?: NextRequest) {
//   const publicDemo = req?.nextUrl?.searchParams.get('publicDemo') === '1'
//   const userId = await resolveSessionOrPublicDemoUserId(req, publicDemo)
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   const [user, agent, deals, outcomes, ledger, inspector] = await Promise.all([
//     prisma.user.findUnique({
//       where: { id: userId },
//       select: {
//         id: true,
//         email: true,
//         name: true,
//         plan: true,
//         activeEntitlements: true,
//         creditBalanceCents: true,
//         lowBalanceWarnedAt: true,
//         stripeCustomerId: true,
//         stripeSubscriptionId: true,
//         stripeProSubscriptionId: true,
//       },
//     }),
//     prisma.bookedAgent.findFirst({
//       where: { userId },
//       orderBy: { createdAt: 'desc' },
//       select: {
//         id: true,
//         name: true,
//         status: true,
//         pausedReason: true,
//         mode: true,
//         dailyNewLeads: true,
//         monthlyBudgetCents: true,
//         leadsResearched: true,
//         repliesReceived: true,
//         meetingsBooked: true,
//         totalSpent: true,
//         lastTickAt: true,
//       },
//     }),
//     prisma.deal.findMany({
//       where: { userId },
//       orderBy: { updatedAt: 'desc' },
//       take: 6,
//       select: {
//         id: true,
//         title: true,
//         value: true,
//         currency: true,
//         status: true,
//         probability: true,
//         wonAt: true,
//         updatedAt: true,
//         stage: { select: { name: true } },
//       },
//     }),
//     prisma.outcome.findMany({
//       where: { userId },
//       orderBy: { createdAt: 'desc' },
//       take: 12,
//       select: {
//         id: true,
//         type: true,
//         amountCents: true,
//         status: true,
//         stripeSyncedAt: true,
//         createdAt: true,
//       },
//     }),
//     prisma.creditLedger.findMany({
//       where: { userId },
//       orderBy: { createdAt: 'desc' },
//       take: 12,
//       select: {
//         id: true,
//         kind: true,
//         amountCents: true,
//         balanceAfterCents: true,
//         description: true,
//         stripeCreditGrantId: true,
//         stripeCheckoutSessionId: true,
//         createdAt: true,
//       },
//     }),
//     getLiveStripeControlPlaneInspector(userId).catch(() => null),
//   ])

//   return NextResponse.json({
//     stripeConfigured: isStripeConfigured(),
//     stripeTestMode: isStripeTestMode(),
//     publicSandboxActive: user?.email === PUBLIC_JUDGE_DEMO_EMAIL,
//     stripePublishableKey: getStripePublishableKey(),
//     stripePublishableKeyConfigured: Boolean(getStripePublishableKey()),
//     availableEntitlements: Object.values(BOOKED_ENTITLEMENTS),
//     tierSchedule: METER_SPECS,
//     proCurrencies: PRO_CURRENCY_OPTIONS,
//     mcpTools: billingTools.map((t) => ({ name: t.name, description: t.description })),
//     user,
//     agent,
//     deals: deals.map((d) => ({
//       id: d.id,
//       title: d.title,
//       value: d.value,
//       currency: d.currency,
//       status: d.status,
//       probability: d.probability,
//       stageName: d.stage?.name ?? 'Pipeline',
//       wonAt: d.wonAt,
//       updatedAt: d.updatedAt,
//     })),
//     outcomes,
//     ledger,
//     inspector,
//   })
// }

// export async function POST(req: NextRequest) {
//   const body = await req.json().catch(() => ({}))
//   const userId = await resolveSessionOrPublicDemoUserId(req, Boolean(body?.publicDemo))
//   if (!userId) {
//     return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
//   }

//   const rl = checkRateLimit(`stripedemo:${userId}`, 40, 60_000)
//   if (!rl.allowed) {
//     return NextResponse.json({ error: 'Rate limit exceeded. Wait a few seconds.' }, { status: 429 })
//   }

//   const action = typeof body?.action === 'string' ? body.action : ''

//   try {
//     if (action === 'bootstrap') {
//       const dbUser = await prisma.user.findUniqueOrThrow({
//         where: { id: userId },
//         select: { creditBalanceCents: true, stripeCustomerId: true, stripeSubscriptionId: true },
//       })
//       const { agent } = await ensureDemoAgentAndList(userId)

//       if (!isStripeConfigured()) {
//         let creditGrantId: string | null = null
//         if (dbUser.creditBalanceCents < 2500) {
//           creditGrantId = `credgr_sandbox_${Date.now()}`
//           await recordTopUpFromCheckout({
//             userId,
//             sessionId: `demo_bootstrap_${userId}_${Date.now()}`,
//             amountCents: 5000,
//             creditGrantId,
//           })
//         }
//         await prisma.user.update({
//           where: { id: userId },
//           data: {
//             bookedEnabled: true,
//             stripeCustomerId: dbUser.stripeCustomerId || 'cus_sandbox_demo',
//             stripeSubscriptionId: dbUser.stripeSubscriptionId || 'sub_sandbox_metered',
//           },
//         })
//         await prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: { status: 'running', pausedReason: null, lastTickAt: new Date() },
//         })
//         return NextResponse.json({
//           ok: true,
//           customerId: dbUser.stripeCustomerId || 'cus_sandbox_demo',
//           subscriptionId: dbUser.stripeSubscriptionId || 'sub_sandbox_metered',
//           creditGrantId,
//           agentId: agent.id,
//         })
//       }

//       const stripe = getStripe()
//       await ensureBookedStripeCatalog(stripe)

//       const customerId = await ensureCustomer(userId)
//       const paymentMethodId = await ensureTestDefaultCard(customerId)
//       const subscriptionId = await ensureMeteredSubscription(userId)
//       const alerts = await ensureCustomerBudgetAlerts({
//         customerId,
//         monthlyBudgetCents: 25000,
//       }).catch(() => null)

//       let creditGrantId: string | null = null
//       if (dbUser.creditBalanceCents < 2500) {
//         const seedSessionId = `demo_bootstrap_${userId}_${Date.now()}`
//         const grant = await grantTopUpCredits({
//           customerId,
//           sessionId: seedSessionId,
//           amountCents: 5000,
//           userId,
//         })
//         creditGrantId = grant.id
//         await recordTopUpFromCheckout({
//           userId,
//           sessionId: seedSessionId,
//           amountCents: 5000,
//           creditGrantId: grant.id,
//         })
//       }

//       await prisma.user.update({
//         where: { id: userId },
//         data: { bookedEnabled: true },
//       })

//       if (agent.status !== 'running') {
//         await prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: { status: 'running', pausedReason: null, lastTickAt: new Date() },
//         })
//       }

//       return NextResponse.json({
//         ok: true,
//         customerId,
//         paymentMethodId,
//         subscriptionId,
//         creditGrantId,
//         alerts,
//         agentId: agent.id,
//       })
//     }

//     if (action === 'fire_outcome') {
//       const outcomeType = body?.outcomeType as OutcomeType
//       if (!outcomeType || !(outcomeType in METER_SPECS)) {
//         return NextResponse.json({ error: 'Invalid outcomeType' }, { status: 400 })
//       }

//       const { list, agent } = await ensureDemoAgentAndList(userId)
//       const suffix = Date.now().toString().slice(-5)
//       const lead = await prisma.lead.create({
//         data: {
//           leadListId: list.id,
//           firstName:
//             outcomeType === 'meeting_verified'
//               ? 'Elena'
//               : outcomeType === 'positive_reply'
//                 ? 'Marcus'
//                 : 'Priya',
//           lastName: `Demo-${suffix}`,
//           email: `prospect.${suffix}@finstack-demo.example`,
//           company:
//             outcomeType === 'meeting_verified'
//               ? 'NordPay EU'
//               : outcomeType === 'positive_reply'
//                 ? 'CloudLedger SG'
//                 : 'Apex Treasury US',
//           headline: 'VP Payments Infrastructure',
//           score: 92,
//           status: outcomeType === 'lead_researched' ? 'new' : 'replied',
//         },
//       })

//       const stepMap: Record<OutcomeType, string> = {
//         lead_researched: 'draft',
//         contact_unlocked: 'waiting_reply',
//         positive_reply: 'booking',
//         meeting_verified: 'meeting_verified',
//       }

//       const run = await prisma.agentRun.create({
//         data: {
//           agentId: agent.id,
//           leadId: lead.id,
//           status: outcomeType === 'meeting_verified' ? 'completed' : 'active',
//           currentStep: stepMap[outcomeType],
//           emailSubject: `Multi-currency payout automation for ${lead.company}`,
//           meetingVerified: outcomeType === 'meeting_verified',
//         },
//       })

//       await prisma.agentEvent.create({
//         data: { agentRunId: run.id, type: outcomeType, payload: { source: 'stripe_demo' } },
//       })

//       const charged = await chargeOutcome(userId, run.id, outcomeType)
//       if (!charged.ok) {
//         await prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: { status: 'out_of_credits', pausedReason: 'Insufficient prepaid credit balance' },
//         })
//         return NextResponse.json({
//           ok: false,
//           insufficient: true,
//           message:
//             'Insufficient prepaid credits — Booked automatically paused itself before executing paid work!',
//         })
//       }

//       if (!('duplicate' in charged && charged.duplicate)) {
//         await prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: {
//             status: 'running',
//             pausedReason: null,
//             lastTickAt: new Date(),
//             totalSpent: { increment: charged.chargedCents / 100 },
//             ...(outcomeType === 'lead_researched' ? { leadsResearched: { increment: 1 } } : {}),
//             ...(outcomeType === 'positive_reply' ? { repliesReceived: { increment: 1 } } : {}),
//             ...(outcomeType === 'meeting_verified' ? { meetingsBooked: { increment: 1 } } : {}),
//           },
//         })
//       }

//       let syncStats: Awaited<ReturnType<typeof syncPendingMeterEvents>> | null = null
//       if (isStripeConfigured()) {
//         syncStats = await syncPendingMeterEvents().catch(() => null)
//       }

//       return NextResponse.json({
//         ok: true,
//         outcomeType,
//         eventName: METER_SPECS[outcomeType].eventName,
//         runId: run.id,
//         outcomeId: 'outcomeId' in charged ? charged.outcomeId : null,
//         chargedCents: 'chargedCents' in charged ? charged.chargedCents : 0,
//         balanceAfterCents: 'balanceAfterCents' in charged ? charged.balanceAfterCents : null,
//         meterSync: syncStats,
//       })
//     }

//     if (action === 'mint_v2_session') {
//       if (!isStripeConfigured()) {
//         const exp = new Date(Date.now() + 15 * 60_000).toISOString()
//         return NextResponse.json({
//           ok: true,
//           id: `mtras_sandbox_${Date.now()}`,
//           expiresAt: exp,
//           tokenPreview: 'at_sandbox_demo_v2…',
//         })
//       }
//       const v2 = await createV2MeterEventStreamSession()
//       return NextResponse.json({
//         ok: true,
//         id: v2.id,
//         expiresAt: v2.expiresAt,
//         tokenPreview: `${v2.authenticationToken.slice(0, 18)}…`,
//       })
//     }

//     if (action === 'simulate_payment_failure') {
//       const { agent } = await ensureDemoAgentAndList(userId)
//       await Promise.all([
//         prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: { status: 'paused', pausedReason: PAYMENT_FAILED_PAUSE_REASON },
//         }),
//         prisma.user.update({
//           where: { id: userId },
//           data: { lowBalanceWarnedAt: new Date() },
//         }),
//       ])
//       return NextResponse.json({
//         ok: true,
//         agentStatus: 'paused',
//         pausedReason: PAYMENT_FAILED_PAUSE_REASON,
//       })
//     }

//     if (action === 'simulate_cap_stop') {
//       const { agent } = await ensureDemoAgentAndList(userId)
//       await Promise.all([
//         prisma.bookedAgent.update({
//           where: { id: agent.id },
//           data: { status: 'paused', pausedReason: BILLING_ALERT_CAP_REASON },
//         }),
//         prisma.user.update({
//           where: { id: userId },
//           data: { lowBalanceWarnedAt: new Date() },
//         }),
//       ])
//       return NextResponse.json({
//         ok: true,
//         agentStatus: 'paused',
//         pausedReason: BILLING_ALERT_CAP_REASON,
//       })
//     }

//     if (action === 'auto_recharge') {
//       const amountCents = Math.max(500, Math.min(25000, Number(body?.amountCents ?? 2000)))
//       if (!isStripeConfigured()) {
//         const creditGrantId = `credgr_sandbox_${Date.now()}`
//         const paymentIntentId = `pi_sandbox_${Date.now()}`
//         await recordTopUpFromCheckout({
//           userId,
//           sessionId: `demo_recharge_${userId}_${Date.now()}`,
//           amountCents,
//           creditGrantId,
//         })
//         await resumeAgentsAfterPaymentRecovery(userId)
//         await prisma.bookedAgent.updateMany({
//           where: { userId },
//           data: { status: 'running', pausedReason: null },
//         })
//         return NextResponse.json({
//           ok: true,
//           triggered: true,
//           paymentIntentId,
//           creditGrantId,
//           amountCents,
//           agentStatus: 'running',
//         })
//       }
//       const customerId = await ensureCustomer(userId)
//       await ensureTestDefaultCard(customerId)

//       const prevEnv = process.env.STRIPE_AUTO_RECHARGE_CENTS
//       process.env.STRIPE_AUTO_RECHARGE_CENTS = String(amountCents)
//       let rechargeResult
//       try {
//         rechargeResult = await triggerAutoRechargeIfConfigured({
//           userId,
//           customerId,
//           alertId: `alrt_demo_${Date.now()}`,
//         })
//       } finally {
//         if (prevEnv === undefined) {
//           delete process.env.STRIPE_AUTO_RECHARGE_CENTS
//         } else {
//           process.env.STRIPE_AUTO_RECHARGE_CENTS = prevEnv
//         }
//       }

//       await resumeAgentsAfterPaymentRecovery(userId)
//       await prisma.bookedAgent.updateMany({
//         where: { userId },
//         data: { status: 'running', pausedReason: null },
//       })

//       return NextResponse.json({
//         ok: rechargeResult.triggered,
//         ...rechargeResult,
//         agentStatus: 'running',
//       })
//     }

//     if (action === 'activate_pro_entitlements') {
//       const requestedCurrency =
//         typeof body?.currency === 'string' ? body.currency.toLowerCase() : 'usd'
//       if (!isStripeConfigured()) {
//         await prisma.user.update({
//           where: { id: userId },
//           data: {
//             plan: 'pro',
//             stripeProSubscriptionId: 'sub_sandbox_pro',
//             activeEntitlements: ALL_PRO_ENTITLEMENT_KEYS,
//           },
//         })
//         return NextResponse.json({
//           ok: true,
//           proSubscriptionId: 'sub_sandbox_pro',
//           currency: requestedCurrency,
//           activeEntitlements: ALL_PRO_ENTITLEMENT_KEYS,
//         })
//       }
//       if (!isStripeTestMode()) {
//         return NextResponse.json(
//           { error: 'Direct test Pro activation requires Stripe Test Mode.' },
//           { status: 403 },
//         )
//       }
//       const stripe = getStripe()
//       await ensureBookedStripeCatalog(stripe)

//       const dbUser = await prisma.user.findUniqueOrThrow({
//         where: { id: userId },
//         select: { stripeProSubscriptionId: true },
//       })
//       const customerId = await ensureCustomer(userId)
//       const pmId = await ensureTestDefaultCard(customerId)
//       const priceId = await resolveProPriceId(stripe)
//       if (!priceId) {
//         return NextResponse.json({ error: 'Pro price not available' }, { status: 500 })
//       }

//       let resolvedCurrency = requestedCurrency
//       let proSubId = dbUser.stripeProSubscriptionId
//       if (!proSubId) {
//         let sub
//         try {
//           sub = await stripe.subscriptions.create({
//             customer: customerId,
//             items: [{ price: priceId }],
//             currency: requestedCurrency,
//             ...(pmId ? { default_payment_method: pmId } : {}),
//             metadata: { userId, planType: 'booked_pro' },
//           })
//         } catch {
//           // If the customer already holds a USD metered subscription, Stripe settles additional
//           // subscriptions on the same customer in USD.
//           resolvedCurrency = 'usd'
//           sub = await stripe.subscriptions.create({
//             customer: customerId,
//             items: [{ price: priceId }],
//             currency: 'usd',
//             ...(pmId ? { default_payment_method: pmId } : {}),
//             metadata: { userId, planType: 'booked_pro' },
//           })
//         }
//         if (sub.status === 'incomplete' && sub.latest_invoice && pmId) {
//           const invId =
//             typeof sub.latest_invoice === 'string' ? sub.latest_invoice : sub.latest_invoice.id
//           await stripe.invoices.pay(invId, { payment_method: pmId }).catch(() => null)
//         }
//         proSubId = sub.id
//         await prisma.user.update({
//           where: { id: userId },
//           data: { stripeProSubscriptionId: proSubId, plan: 'pro' },
//         })
//       }

//       // Stripe Entitlements engine materializes active entitlements asynchronously (~1-3s after invoice payment)
//       let keys: string[] = []
//       for (let attempt = 0; attempt < 6; attempt++) {
//         keys = await syncCustomerEntitlementsFromStripe(userId, customerId)
//         if (keys.length >= 3) break
//         await new Promise((r) => setTimeout(r, 1200))
//       }
//       return NextResponse.json({
//         ok: true,
//         proSubscriptionId: proSubId,
//         currency: resolvedCurrency,
//         activeEntitlements: keys,
//       })
//     }

//     if (action === 'mark_deal_won') {
//       const dealId = typeof body?.dealId === 'string' ? body.dealId : ''
//       if (!dealId) {
//         return NextResponse.json({ error: 'dealId is required' }, { status: 400 })
//       }
//       const deal = await markDealWonFromStripePayment({
//         userId,
//         dealId,
//         amountTotalCents: body?.amountCents ? Number(body.amountCents) : 250000,
//         currency: typeof body?.currency === 'string' ? body.currency : 'usd',
//         sessionId: `cs_demo_paid_${Date.now()}`,
//       })
//       return NextResponse.json({
//         ok: true,
//         dealId: deal.id,
//         status: deal.status,
//       })
//     }

//     if (action === 'mcp_call') {
//       const toolName = typeof body?.toolName === 'string' ? body.toolName : ''
//       const tool = billingTools.find((t) => t.name === toolName)
//       if (!tool) {
//         return NextResponse.json({ error: `Unknown MCP tool: ${toolName}` }, { status: 400 })
//       }
//       const rawOutput = await tool.handler(
//         typeof body?.args === 'object' && body.args ? body.args : {},
//         userId,
//       )
//       return NextResponse.json({
//         ok: true,
//         toolName,
//         result: JSON.parse(rawOutput),
//       })
//     }

//     return NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 })
//   } catch (err) {
//     console.error(`[stripe/demo:${action}] error:`, err)
//     return NextResponse.json(
//       { error: err instanceof Error ? err.message : 'Demo action failed' },
//       { status: 500 },
//     )
//   }
// }
