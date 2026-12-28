// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import type { McpTool } from '../types'

export const billingTools: McpTool[] = []

// ===== ORIGINAL PAYMENT CODE =====
// import type { McpTool } from '../types'
// import {
//   createDealPaymentLinkAndQuote,
//   getLiveStripeControlPlaneInspector,
//   refundOutcome,
// } from '@/lib/billing'
// import { prisma } from '@/lib/prisma'

// export const billingTools: McpTool[] = [
//   {
//     name: 'stripe_get_credit_budget',
//     description:
//       'Retrieve the autonomous agent Stripe Credit Grant balance, Entitlements, monthly meter summaries, and unit-economics margin.',
//     params: {},
//     handler: async (_args, userId) => {
//       const [user, snapshot] = await Promise.all([
//         prisma.user.findUnique({
//           where: { id: userId },
//           select: { plan: true, activeEntitlements: true, creditBalanceCents: true },
//         }),
//         getLiveStripeControlPlaneInspector(userId),
//       ])
//       return JSON.stringify(
//         {
//           plan: user?.plan ?? 'free',
//           activeEntitlements: user?.activeEntitlements ?? [],
//           localWalletUsd: ((user?.creditBalanceCents ?? 0) / 100).toFixed(2),
//           stripeCreditSummary: snapshot.creditSummary,
//           meterSummaries: snapshot.meterSummaries,
//           unitEconomics: snapshot.unitEconomics,
//         },
//         null,
//         2,
//       )
//     },
//   },
//   {
//     name: 'stripe_preview_upcoming_invoice',
//     description:
//       'Preview the upcoming mid-cycle Stripe metered outcome invoice (including graduated tier pricing and Credit Grant drawdown).',
//     params: {},
//     handler: async (_args, userId) => {
//       const snapshot = await getLiveStripeControlPlaneInspector(userId)
//       return JSON.stringify(
//         {
//           upcomingInvoice: snapshot.upcomingInvoice,
//           proUpgradePreview: snapshot.proUpgradePreview,
//         },
//         null,
//         2,
//       )
//     },
//   },
//   {
//     name: 'stripe_create_deal_payment_link',
//     description:
//       'Generate a live Stripe Payment Link (and optional B2B Quote) for a prospect run or CRM Deal that auto-marks the Deal Closed Won when paid.',
//     params: {
//       amountCents: {
//         type: 'number',
//         description: 'Contract amount in minor units (e.g. 250000 for $2,500.00)',
//       },
//       title: {
//         type: 'string',
//         description: 'Line item title shown on Stripe Checkout / Quote',
//         optional: true,
//       },
//       runId: {
//         type: 'string',
//         description: 'Optional Booked AgentRun ID to link to the CRM Deal',
//         optional: true,
//       },
//       currency: {
//         type: 'string',
//         description: 'Currency code: usd, eur, gbp, sgd, or inr (defaults to usd)',
//         optional: true,
//       },
//       createQuote: {
//         type: 'boolean',
//         description: 'Also generate and finalize a formal Stripe Quote',
//         optional: true,
//       },
//     },
//     handler: async (args, userId) => {
//       const res = await createDealPaymentLinkAndQuote({
//         userId,
//         amountCents: Number(args.amountCents || 250000),
//         title: typeof args.title === 'string' ? args.title : null,
//         runId: typeof args.runId === 'string' ? args.runId : null,
//         currency: typeof args.currency === 'string' ? args.currency : 'usd',
//         createQuote: Boolean(args.createQuote),
//       })
//       return JSON.stringify(res, null, 2)
//     },
//   },
//   {
//     name: 'stripe_dispute_outcome_refund',
//     description:
//       'Self-serve dispute/refund a charged Booked outcome within 7 days (cancels Stripe meter event <24h or issues promotional Credit Grant >24h).',
//     params: {
//       outcomeId: {
//         type: 'string',
//         description: 'ID of the charged Outcome row to refund',
//       },
//       reason: {
//         type: 'string',
//         description: 'Optional dispute reason',
//         optional: true,
//       },
//     },
//     handler: async (args, userId) => {
//       const res = await refundOutcome({
//         userId,
//         outcomeId: String(args.outcomeId ?? ''),
//         reason: typeof args.reason === 'string' ? args.reason : 'Disputed via Stripe MCP tool',
//       })
//       return JSON.stringify(res, null, 2)
//     },
//   },
// ]
