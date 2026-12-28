// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import { redirect } from 'next/navigation'

export default function StripeDemoHubPage() {
  redirect('/booked')
}

// ===== ORIGINAL PAYMENT CODE =====
// 'use client'

// import { useCallback, useEffect, useMemo, useState } from 'react'
// import { useSession } from 'next-auth/react'
// import Link from 'next/link'
// import {
//   Activity,
//   AlertTriangle,
//   ArrowLeft,
//   ArrowRight,
//   ArrowUpRight,
//   Check,
//   CheckCircle2,
//   ChevronDown,
//   Clock,
//   Copy,
//   CreditCard,
//   ExternalLink,
//   Film,
//   Globe,
//   Loader2,
//   Lock,
//   PauseCircle,
//   Play,
//   RefreshCw,
//   RotateCcw,
//   ShieldCheck,
//   Sparkles,
//   Terminal,
//   Wallet,
//   Zap,
// } from 'lucide-react'
// import { EmbeddedCheckoutDrawer } from '@/components/EmbeddedCheckoutDrawer'
// import { normalizeMcpToolResult, reconcileStripeCreditSummary } from '@/lib/mcp/server'

// type OutcomeType =
//   | 'lead_researched'
//   | 'contact_unlocked'
//   | 'positive_reply'
//   | 'meeting_verified'

// interface DemoSnapshot {
//   stripeConfigured: boolean
//   stripeTestMode: boolean
//   publicSandboxActive?: boolean
//   stripePublishableKey: string | null
//   stripePublishableKeyConfigured: boolean
//   availableEntitlements: Array<{
//     lookupKey: string
//     name: string
//     description: string
//   }>
//   proCurrencies: Record<string, { amountCents: number; symbol: string; label: string }>
//   mcpTools: Array<{ name: string; description: string }>
//   user: {
//     id: string
//     email: string
//     name: string | null
//     plan: string
//     activeEntitlements: string[]
//     creditBalanceCents: number
//     lowBalanceWarnedAt: string | null
//     stripeCustomerId: string | null
//     stripeSubscriptionId: string | null
//     stripeProSubscriptionId: string | null
//   } | null
//   agent: {
//     id: string
//     name: string
//     status: string
//     pausedReason: string | null
//     mode: string
//     dailyNewLeads: number
//     monthlyBudgetCents: number | null
//     leadsResearched: number
//     repliesReceived: number
//     meetingsBooked: number
//     totalSpent: number
//     lastTickAt: string | null
//   } | null
//   deals: Array<{
//     id: string
//     title: string
//     value: number | null
//     currency: string
//     status: string
//     probability: number | null
//     stageName: string
//     wonAt: string | null
//     updatedAt: string
//   }>
//   outcomes: Array<{
//     id: string
//     type: OutcomeType
//     amountCents: number
//     status: string
//     stripeSyncedAt: string | null
//     refundReason: string | null
//     createdAt: string
//   }>
//   ledger: Array<{
//     id: string
//     kind: string
//     amountCents: number
//     balanceAfterCents: number
//     description: string
//     stripeCreditGrantId: string | null
//     stripeCheckoutSessionId: string | null
//     createdAt: string
//   }>
//   inspector: {
//     customerId: string | null
//     creditSummary: {
//       stripeAvailableCents: number
//       stripeLedgerCents: number
//       localWalletCents: number
//       sandboxCreditGrantCents?: number
//       sandboxSeedOffsetCents?: number
//       inSync: boolean
//     } | null
//     upcomingInvoice: {
//       subtotalCents: number
//       creditAppliedCents: number
//       amountDueCents: number
//       currency: string
//     } | null
//     meterSummaries: Record<OutcomeType, number>
//     unitEconomics: {
//       outcomesBilledCents: number
//       estimatedAiComputeCents: number
//       grossMarginPercent: number
//     }
//   } | null
// }

// interface ApiEventLog {
//   id: string
//   ts: string
//   api: string
//   summary: string
//   resourceIds: string[]
//   externalUrl?: string
//   latencyMs: number
//   status: 'ok' | 'warn' | 'err'
// }

// interface ClockSimulationResult {
//   testClockId: string
//   customerId: string
//   creditGrantId: string
//   invoiceId: string
//   invoiceStatus: string | null
//   subtotalCents: number
//   creditAppliedCents: number
//   amountPaidCents: number
//   hostedInvoiceUrl: string | null
//   invoicePdf: string | null
//   lines: Array<{ description: string; quantity: number; amountCents: number }>
// }

// function fmtUsd(cents: number): string {
//   const abs = Math.abs(cents) / 100
//   return `${cents < 0 ? '-' : ''}$${abs.toFixed(2)}`
// }

// function calcGraduatedCents(
//   qty: number,
//   tiers: Array<{ upTo: number | 'inf'; unitCents: number }>,
// ): number {
//   let remaining = Math.max(0, Math.floor(qty))
//   let prevCap = 0
//   let total = 0
//   for (const tier of tiers) {
//     if (remaining <= 0) break
//     if (tier.upTo === 'inf') {
//       total += remaining * tier.unitCents
//       remaining = 0
//     } else {
//       const bracketSize = tier.upTo - prevCap
//       const used = Math.min(remaining, bracketSize)
//       total += used * tier.unitCents
//       remaining -= used
//       prevCap = tier.upTo
//     }
//   }
//   return total
// }

// async function timedFetch(
//   input: RequestInfo | URL,
//   init?: RequestInit,
// ): Promise<{ res: Response; latencyMs: number }> {
//   const started = Date.now()
//   const res = await fetch(input, init)
//   return { res, latencyMs: Math.max(1, Date.now() - started) }
// }

// function makeLogEntry(entry: Omit<ApiEventLog, 'id' | 'ts'>): ApiEventLog {
//   const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
//   return {
//     ...entry,
//     id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
//     ts,
//   }
// }

// const TOUR_STEPS = [
//   {
//     num: 1,
//     short: 'Fund Wallet & Pro',
//     title: 'Step 1 · Fund Your Prepaid Wallet or Unlock Pro',
//     subtitle:
//       'Booked charges $0 per seat. Preload a Stripe Credit Grant wallet or subscribe to Pro in 5 local currencies using in-app Embedded Checkout.',
//   },
//   {
//     num: 2,
//     short: 'Bill Outcomes',
//     title: 'Step 2 · Trigger Verified Agent Outcomes',
//     subtitle:
//       'Click any outcome below to watch Booked debit the wallet atomically and emit a graduated Stripe Billing Meter event — keeping $0.05 leads masked in escrow until unlocked.',
//   },
//   {
//     num: 3,
//     short: 'Spend Guardrails',
//     title: 'Step 3 · Test Spend Caps & Auto-Recharge',
//     subtitle:
//       'See how Stripe Billing Alerts protect your budget while you sleep: pause the agent at 100% cap, then auto-recharge $20 off-session to resume immediately.',
//   },
//   {
//     num: 4,
//     short: 'Close the Deal',
//     title: 'Step 4 · Send Buyer Payment Link & Close Deal',
//     subtitle:
//       'Once a meeting is booked, Booked generates a Stripe Quote & Payment Link for your buyer — and marks the CRM deal Closed Won automatically when paid.',
//   },
//   {
//     num: 5,
//     short: 'Refunds & Proof',
//     title: 'Step 5 · Instant Refunds, 30-Day Invoice & AI MCP',
//     subtitle:
//       'Prospect no-showed? Cancel the Stripe meter event in 1 click. Plus, fast-forward 30 days with a Stripe Test Clock or query live via MCP.',
//   },
// ] as const

// const STRIPE_20_APIS = [
//   'billing.meters (4 meters)',
//   'billing.meterEvents (v1)',
//   'v2.billing.meterEventSession',
//   'meters.listEventSummaries',
//   'billing.meterEventAdjustments',
//   'prices (graduated + 5 FX)',
//   'billing.creditGrants',
//   'creditBalanceSummaries',
//   'creditBalanceTransactions',
//   'billing.alerts ([WARN]/[CAP])',
//   'paymentIntents (off-session)',
//   'entitlements.features',
//   'entitlements.activeEntitlements',
//   'checkout.sessions (embedded)',
//   'Adaptive Pricing + Tax ID',
//   'paymentLinks.create',
//   'quotes.finalizeQuote',
//   'invoices.createPreview',
//   'billingPortal.sessions',
//   'testHelpers.testClocks + MCP',
// ]

// export default function StripeDemoHubPage() {
//   const { status: authStatus } = useSession()

//   const [data, setData] = useState<DemoSnapshot | null>(null)
//   const [loading, setLoading] = useState(true)
//   const [busyKey, setBusyKey] = useState<string | null>(null)
//   const [guidedStep, setGuidedStep] = useState<string | null>(null)
//   const [logs, setLogs] = useState<ApiEventLog[]>([])

//   // Progressive disclosure navigation state
//   const [activeStep, setActiveStep] = useState<number>(1)
//   const [visitedSteps, setVisitedSteps] = useState<number[]>([1])
//   const [rightTab, setRightTab] = useState<'stream' | 'ledger'>('stream')
//   const [step5Tab, setStep5Tab] = useState<'refund' | 'clock' | 'mcp'>('refund')
//   const [showTierCalc, setShowTierCalc] = useState(false)
//   const [showAllApis, setShowAllApis] = useState(false)

//   // Optional station states
//   const [v2Session, setV2Session] = useState<{
//     id: string
//     expiresAt: string
//     tokenPreview: string
//   } | null>(null)
//   const [simLeads, setSimLeads] = useState(1250)
//   const [simReplies, setSimReplies] = useState(22)
//   const [simMeetings, setSimMeetings] = useState(4)
//   const [proCurrency, setProCurrency] = useState('sgd')

//   // Deal Link & Quote state
//   const [dealTitle, setDealTitle] = useState('NordPay EU — Annual Reconciliation Suite')
//   const [dealAmountUsd, setDealAmountUsd] = useState(2500)
//   const [dealCurrency, setDealCurrency] = useState('usd')
//   const [latestDealArtifact, setLatestDealArtifact] = useState<{
//     url: string
//     paymentLinkId: string
//     quoteId: string | null
//     dealId: string
//   } | null>(null)
//   const [copiedUrl, setCopiedUrl] = useState(false)

//   // Test Clock & MCP state
//   const [clockResult, setClockResult] = useState<ClockSimulationResult | null>(null)
//   const [mcpOutput, setMcpOutput] = useState<string | null>(null)
//   const [activeMcpTool, setActiveMcpTool] = useState<string>('stripe_get_credit_budget')

//   // Embedded Checkout Drawer state
//   const [drawerOpen, setDrawerOpen] = useState(false)
//   const [drawerSecret, setDrawerSecret] = useState<string | null>(null)
//   const [drawerSessionId, setDrawerSessionId] = useState<string | null>(null)
//   const [drawerTitle, setDrawerTitle] = useState('Top Up Prepaid Agent Credits')

//   const goToStep = useCallback((stepNum: number) => {
//     const clamped = Math.min(5, Math.max(1, stepNum))
//     setActiveStep(clamped)
//     setVisitedSteps((prev) => (prev.includes(clamped) ? prev : [...prev, clamped]))
//   }, [])

//   const pushLog = useCallback((entry: Omit<ApiEventLog, 'id' | 'ts'>) => {
//     const next = makeLogEntry(entry)
//     setLogs((prev) => [next, ...prev.slice(0, 24)])
//     setRightTab('stream')
//   }, [])

//   const refresh = useCallback(
//     async (silent = false) => {
//       if (!silent) setLoading(true)
//       try {
//         const { res, latencyMs } = await timedFetch('/api/stripe/demo?publicDemo=1', {
//           cache: 'no-store',
//         })
//         if (!res.ok) return
//         const json = (await res.json()) as DemoSnapshot
//         if (json.inspector?.creditSummary) {
//           json.inspector = {
//             ...json.inspector,
//             creditSummary: reconcileStripeCreditSummary(json.inspector.creditSummary, {
//               ledger: json.ledger,
//               outcomesBilledCents: json.inspector.unitEconomics?.outcomesBilledCents,
//             }),
//           }
//         }
//         setData(json)
//         if (!silent) {
//           pushLog({
//             api: 'GET /api/stripe/demo',
//             summary: 'Connected to live Stripe Sandbox wallet, meters & entitlements',
//             resourceIds: [
//               json.user?.stripeCustomerId,
//               json.user?.stripeSubscriptionId,
//             ].filter(Boolean) as string[],
//             latencyMs,
//             status: 'ok',
//           })
//         }
//       } finally {
//         if (!silent) setLoading(false)
//       }
//     },
//     [pushLog],
//   )

//   useEffect(() => {
//     if (authStatus !== 'loading') {
//       void refresh(false)
//     }
//   }, [authStatus, refresh])

//   const callDemoAction = useCallback(
//     async (
//       key: string,
//       payload: Record<string, unknown>,
//       logMeta: {
//         api: string
//         onSuccess: (res: Record<string, unknown>) => {
//           summary: string
//           ids?: string[]
//           url?: string
//         }
//       },
//     ) => {
//       setBusyKey(key)
//       try {
//         const { res, latencyMs } = await timedFetch('/api/stripe/demo', {
//           method: 'POST',
//           headers: { 'Content-Type': 'application/json' },
//           body: JSON.stringify({ publicDemo: true, ...payload }),
//         })
//         const json = (await res.json()) as Record<string, unknown>
//         if (!res.ok || json.error) {
//           pushLog({
//             api: logMeta.api,
//             summary: String(json.error || 'Request failed'),
//             resourceIds: [],
//             latencyMs,
//             status: 'err',
//           })
//           return null
//         }
//         const info = logMeta.onSuccess(json)
//         pushLog({
//           api: logMeta.api,
//           summary: info.summary,
//           resourceIds: (info.ids ?? []).filter(Boolean),
//           externalUrl: info.url,
//           latencyMs,
//           status: json.insufficient ? 'warn' : 'ok',
//         })
//         await refresh(true)
//         return json
//       } finally {
//         setBusyKey(null)
//       }
//     },
//     [pushLog, refresh],
//   )

//   const tierPreview = useMemo(() => {
//     const leadCents = calcGraduatedCents(simLeads, [
//       { upTo: 1000, unitCents: 5 },
//       { upTo: 10000, unitCents: 4 },
//       { upTo: 'inf', unitCents: 3 },
//     ])
//     const replyCents = calcGraduatedCents(simReplies, [
//       { upTo: 50, unitCents: 200 },
//       { upTo: 250, unitCents: 175 },
//       { upTo: 'inf', unitCents: 150 },
//     ])
//     const meetingCents = calcGraduatedCents(simMeetings, [
//       { upTo: 10, unitCents: 2500 },
//       { upTo: 50, unitCents: 2250 },
//       { upTo: 'inf', unitCents: 2000 },
//     ])
//     const graduatedTotal = leadCents + replyCents + meetingCents
//     const flatTotal = simLeads * 5 + simReplies * 200 + simMeetings * 2500
//     return {
//       leadCents,
//       replyCents,
//       meetingCents,
//       graduatedTotal,
//       savedCents: Math.max(0, flatTotal - graduatedTotal),
//     }
//   }, [simLeads, simReplies, simMeetings])

//   const openEmbeddedCheckout = useCallback(
//     async (opts: {
//       mode: 'payment' | 'subscription'
//       amountCents?: number
//       currency?: string
//       title: string
//     }) => {
//       setBusyKey(`checkout_${opts.mode}_${opts.amountCents ?? opts.currency}`)
//       try {
//         const { res, latencyMs } = await timedFetch('/api/stripe/checkout', {
//           method: 'POST',
//           headers: { 'Content-Type': 'application/json' },
//           body: JSON.stringify({
//             publicDemo: true,
//             mode: opts.mode,
//             amountCents: opts.amountCents,
//             currency: opts.currency,
//             embedded: true,
//             returnToDemo: true,
//             returnPath: '/stripe-demo',
//           }),
//         })
//         const json = (await res.json()) as {
//           clientSecret?: string
//           sessionId?: string
//           url?: string
//           error?: string
//         }
//         if (!res.ok || json.error) {
//           pushLog({
//             api: 'POST /api/stripe/checkout',
//             summary: json.error || 'Checkout creation failed',
//             resourceIds: [],
//             latencyMs,
//             status: 'err',
//           })
//           return
//         }

//         pushLog({
//           api: 'checkout.sessions.create (embedded)',
//           summary: `Opened ${opts.title} with Adaptive Pricing & Tax ID collection`,
//           resourceIds: json.sessionId ? [json.sessionId] : [],
//           latencyMs,
//           status: 'ok',
//         })

//         if (json.clientSecret && data?.stripePublishableKey) {
//           setDrawerTitle(opts.title)
//           setDrawerSecret(json.clientSecret)
//           setDrawerSessionId(json.sessionId ?? null)
//           setDrawerOpen(true)
//         } else if (json.url) {
//           window.open(json.url, '_blank', 'noopener,noreferrer')
//         }
//       } finally {
//         setBusyKey(null)
//       }
//     },
//     [data?.stripePublishableKey, pushLog],
//   )

//   const openPortal = useCallback(
//     async (flow?: 'payment_method_update') => {
//       setBusyKey(`portal_${flow ?? 'home'}`)
//       try {
//         const { res, latencyMs } = await timedFetch('/api/stripe/portal', {
//           method: 'POST',
//           headers: { 'Content-Type': 'application/json' },
//           body: JSON.stringify({
//             publicDemo: true,
//             returnPath: '/stripe-demo',
//             ...(flow ? { flow } : {}),
//           }),
//         })
//         const json = (await res.json()) as { url?: string; error?: string }
//         if (!res.ok || !json.url) {
//           pushLog({
//             api: 'billingPortal.sessions.create',
//             summary: json.error || 'Click "Instant $50 Grant" in Step 1 first to initialize customer',
//             resourceIds: [],
//             latencyMs,
//             status: 'warn',
//           })
//           return
//         }
//         pushLog({
//           api: 'billingPortal.sessions.create',
//           summary: 'Opened Stripe Customer Portal in new tab',
//           resourceIds: [],
//           externalUrl: json.url,
//           latencyMs,
//           status: 'ok',
//         })
//         window.open(json.url, '_blank', 'noopener,noreferrer')
//       } finally {
//         setBusyKey(null)
//       }
//     },
//     [pushLog],
//   )

//   const handleGenerateDealLink = useCallback(async () => {
//     setBusyKey('deal_link')
//     try {
//       const { res, latencyMs } = await timedFetch('/api/stripe/deal-link', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({
//           publicDemo: true,
//           title: dealTitle,
//           amountCents: Math.max(100, Math.round(dealAmountUsd * 100)),
//           currency: dealCurrency,
//           createQuote: true,
//         }),
//       })
//       const json = (await res.json()) as {
//         url?: string
//         paymentLinkId?: string
//         quoteId?: string | null
//         dealId?: string
//         error?: string
//       }
//       if (!res.ok || !json.url || !json.dealId || !json.paymentLinkId) {
//         pushLog({
//           api: 'paymentLinks.create + quotes.finalizeQuote',
//           summary: json.error || 'Failed to generate Deal Payment Link',
//           resourceIds: [],
//           latencyMs,
//           status: 'err',
//         })
//         return null
//       }
//       const artifact = {
//         url: json.url,
//         paymentLinkId: json.paymentLinkId,
//         quoteId: json.quoteId ?? null,
//         dealId: json.dealId,
//       }
//       setLatestDealArtifact(artifact)
//       pushLog({
//         api: 'paymentLinks.create + quotes.finalizeQuote',
//         summary: `Generated live Payment Link & finalized Quote for "${dealTitle}"`,
//         resourceIds: [json.paymentLinkId, json.quoteId ?? ''].filter(Boolean),
//         externalUrl: json.url,
//         latencyMs,
//         status: 'ok',
//       })
//       await refresh(true)
//       return artifact
//     } finally {
//       setBusyKey(null)
//     }
//   }, [dealAmountUsd, dealCurrency, dealTitle, pushLog, refresh])

//   const handleRefundOutcome = useCallback(
//     async (outcomeId: string) => {
//       setBusyKey(`refund_${outcomeId}`)
//       try {
//         const { res, latencyMs } = await timedFetch('/api/billing/refund', {
//           method: 'POST',
//           headers: { 'Content-Type': 'application/json' },
//           body: JSON.stringify({
//             publicDemo: true,
//             outcomeId,
//             reason: 'Prospect no-show disputed on Live Demo Hub',
//           }),
//         })
//         const json = (await res.json()) as {
//           ok?: boolean
//           refundCents?: number
//           refundedCents?: number
//           error?: string
//         }
//         if (!res.ok || !json.ok) {
//           pushLog({
//             api: 'POST /api/billing/refund',
//             summary: json.error || 'Refund failed',
//             resourceIds: [outcomeId],
//             latencyMs,
//             status: 'err',
//           })
//           return
//         }
//         const creditedCents = json.refundCents ?? json.refundedCents ?? 0
//         pushLog({
//           api: 'billing.meterEventAdjustments.create (cancel)',
//           summary: `Cancelled meter event & refunded ${fmtUsd(creditedCents)} back to wallet`,
//           resourceIds: [outcomeId],
//           latencyMs,
//           status: 'ok',
//         })
//         await refresh(true)
//       } finally {
//         setBusyKey(null)
//       }
//     },
//     [pushLog, refresh],
//   )

//   const handleRunTestClock = useCallback(async () => {
//     setBusyKey('test_clock')
//     try {
//       const { res, latencyMs } = await timedFetch('/api/stripe/simulate-clock', {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({
//           publicDemo: true,
//           leadsCount: 450,
//           repliesCount: 12,
//           meetingsCount: 3,
//           prepaidCreditCents: 10000,
//         }),
//       })
//       const json = (await res.json()) as ClockSimulationResult & {
//         clockId?: string
//         status?: string | null
//         error?: string
//       }
//       if (!res.ok || json.error) {
//         pushLog({
//           api: 'testHelpers.testClocks (30-day advance)',
//           summary: json.error || 'Test Clock simulation failed',
//           resourceIds: [],
//           latencyMs,
//           status: 'err',
//         })
//         return
//       }
//       const normalizedClock: ClockSimulationResult = {
//         ...json,
//         testClockId: json.testClockId || json.clockId || '',
//         invoiceStatus: json.invoiceStatus || json.status || 'paid',
//       }
//       setClockResult(normalizedClock)
//       pushLog({
//         api: 'testHelpers.testClocks.advance → finalizeInvoice',
//         summary: `30-day invoice finalized: ${fmtUsd(json.subtotalCents)} − ${fmtUsd(json.creditAppliedCents)} credit = ${fmtUsd(json.amountPaidCents)} paid`,
//         resourceIds: [normalizedClock.testClockId, json.invoiceId].filter(Boolean),
//         externalUrl: json.hostedInvoiceUrl ?? undefined,
//         latencyMs,
//         status: 'ok',
//       })
//     } finally {
//       setBusyKey(null)
//     }
//   }, [pushLog])

//   const handleRunMcpTool = async (toolName: string) => {
//     setActiveMcpTool(toolName)
//     const args =
//       toolName === 'stripe_create_deal_payment_link'
//         ? {
//             title: 'MCP Autonomous Deal — FinStack SG',
//             amountCents: 180000,
//             currency: 'sgd',
//             createQuote: true,
//           }
//         : {}
//     const res = await callDemoAction(
//       `mcp_${toolName}`,
//       { action: 'mcp_call', toolName, args },
//       {
//         api: `POST /api/mcp (${toolName})`,
//         onSuccess: () => ({
//           summary: `Executed MCP tool "${toolName}" against live Stripe Control Plane`,
//         }),
//       },
//     )
//     if (res?.result) {
//       const normalized = normalizeMcpToolResult(toolName, res.result, {
//         ledger: data?.ledger,
//         outcomesBilledCents: data?.inspector?.unitEconomics?.outcomesBilledCents,
//       })
//       setMcpOutput(JSON.stringify(normalized, null, 2))
//     }
//   }

//   // Visual 5-Step Auto-Guided Walkthrough (moves step-by-step so user sees everything!)
//   const runGuidedFullDemo = async () => {
//     goToStep(1)
//     setGuidedStep('Step 1/5 · Funding $50 Stripe Credit Grant & syncing Pro Entitlements…')
//     await callDemoAction(
//       'guided',
//       { action: 'bootstrap' },
//       {
//         api: 'customers.create + subscriptions.create + creditGrants.create',
//         onSuccess: (r) => ({
//           summary: 'Provisioned Stripe Customer, 4-meter subscription & $50 Credit Grant',
//           ids: [String(r.customerId ?? ''), String(r.creditGrantId ?? '')],
//         }),
//       },
//     )
//     await callDemoAction(
//       'guided',
//       { action: 'activate_pro_entitlements', currency: proCurrency },
//       {
//         api: 'subscriptions.create + entitlements.activeEntitlements.list',
//         onSuccess: (r) => ({
//           summary: `Activated Booked Pro (${String(r.currency ?? proCurrency).toUpperCase()}) entitlements`,
//           ids: [String(r.proSubscriptionId ?? '')],
//         }),
//       },
//     )

//     goToStep(2)
//     setGuidedStep('Step 2/5 · Emitting Verified Meeting ($25) on Stripe Billing Meter…')
//     await callDemoAction(
//       'guided',
//       { action: 'fire_outcome', outcomeType: 'meeting_verified' },
//       {
//         api: 'billing.meterEvents.create (booked_meeting_verified)',
//         onSuccess: (r) => ({
//           summary: `Debited ${fmtUsd(Number(r.chargedCents ?? 2500))} & synced verified meeting meter event`,
//           ids: [String(r.outcomeId ?? '')],
//         }),
//       },
//     )

//     goToStep(3)
//     setGuidedStep('Step 3/5 · Testing Off-Session Wallet Auto-Recharge (+$20)…')
//     await callDemoAction(
//       'guided',
//       { action: 'auto_recharge', amountCents: 2000 },
//       {
//         api: 'paymentIntents.create (off_session) + creditGrants.create',
//         onSuccess: (r) => ({
//           summary: 'Charged saved Visa $20 off-session, minted CreditGrant & kept agent running',
//           ids: [String(r.paymentIntentId ?? ''), String(r.creditGrantId ?? '')],
//         }),
//       },
//     )

//     goToStep(4)
//     setGuidedStep('Step 4/5 · Generating Buyer Payment Link & Marking Deal Closed Won…')
//     const dealArt = await handleGenerateDealLink()
//     if (dealArt?.dealId) {
//       await callDemoAction(
//         'guided',
//         {
//           action: 'mark_deal_won',
//           dealId: dealArt.dealId,
//           amountCents: dealAmountUsd * 100,
//           currency: dealCurrency,
//         },
//         {
//           api: 'webhook: checkout.session.completed → Closed Won',
//           onSuccess: (r) => ({
//             summary: 'Buyer payment verified — marked CRM Deal Closed Won!',
//             ids: [String(r.dealId ?? '')],
//           }),
//         },
//       )
//     }

//     goToStep(5)
//     setStep5Tab('mcp')
//     setGuidedStep('Step 5/5 · Querying Live Budget via Agentic MCP Server…')
//     await handleRunMcpTool('stripe_get_credit_budget')

//     setGuidedStep(null)
//   }

//   const walletCents = data?.user?.creditBalanceCents ?? 0
//   const activeEnts = data?.user?.activeEntitlements ?? []
//   const agentStatus = data?.agent?.status ?? 'running'
//   const grossMargin = data?.inspector?.unitEconomics.grossMarginPercent ?? 99.5
//   const wonDealsValue = (data?.deals ?? [])
//     .filter((d) => d.status === 'won')
//     .reduce((acc, d) => acc + (d.value ?? 0), 0)
//   const currentStepMeta = TOUR_STEPS[activeStep - 1]
//   const refundableOutcomes = (data?.outcomes ?? []).filter((o) => o.status === 'charged')

//   return (
//     <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
//       {/* ── Clean Distraction-Free Top Bar ── */}
//       <header className="sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur">
//         <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
//           <div className="flex items-center gap-3">
//             <Link href="/pitch" className="flex items-center gap-2">
//               <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-indigo-600 text-white font-black text-sm">
//                 B
//               </span>
//               <span className="font-bold text-sm text-slate-900 dark:text-white">
//                 Booked <span className="text-indigo-600">×</span> Stripe
//               </span>
//             </Link>
//             <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
//               <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
//               Live Sandbox · No Login Needed
//             </span>
//           </div>

//           <nav className="flex items-center gap-2 text-xs font-semibold">
//             <Link
//               href="/demo-video"
//               className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
//             >
//               <Film className="w-3.5 h-3.5 text-indigo-500" />
//               <span className="hidden sm:inline">2-Min Video</span>
//             </Link>
//             <Link
//               href="/booked"
//               className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
//             >
//               Agent App (/booked)
//             </Link>
//             <Link
//               href="/pitch"
//               className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition"
//             >
//               Pitch Deck
//             </Link>
//           </nav>
//         </div>
//       </header>

//       <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
//         {/* ── Simple Welcome Banner + 3 Core Live Metrics ── */}
//         <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-5 sm:p-6 shadow-md">
//           <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
//             <div className="space-y-1 max-w-xl">
//               <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
//                 <Sparkles className="w-3.5 h-3.5" />
//                 Interactive 5-Step Walkthrough
//               </div>
//               <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
//                 Pay Only for Verified AI Sales Outcomes
//               </h1>
//               <p className="text-xs sm:text-sm text-slate-300">
//                 Click through Steps 1 → 5 below at your own pace, or hit{' '}
//                 <strong className="text-white">Auto-Play Tour</strong> to watch every real Stripe API execute automatically.
//               </p>
//             </div>

//             <div className="flex flex-wrap items-center gap-2.5 shrink-0">
//               <button
//                 type="button"
//                 disabled={Boolean(busyKey) || Boolean(guidedStep)}
//                 onClick={() => void runGuidedFullDemo()}
//                 className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md transition disabled:opacity-60 cursor-pointer"
//               >
//                 {guidedStep ? (
//                   <Loader2 className="w-4 h-4 animate-spin" />
//                 ) : (
//                   <Play className="w-4 h-4 fill-current" />
//                 )}
//                 {guidedStep ? 'Running Tour…' : 'Auto-Play 30s Tour'}
//               </button>
//               <button
//                 type="button"
//                 disabled={loading}
//                 onClick={() => void refresh(false)}
//                 title="Refresh live Stripe state"
//                 className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition cursor-pointer"
//               >
//                 <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
//                 Sync
//               </button>
//             </div>
//           </div>

//           {guidedStep && (
//             <div className="mt-4 rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-3.5 py-2 text-xs text-emerald-200 flex items-center gap-2">
//               <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
//               <span>{guidedStep}</span>
//             </div>
//           )}

//           {/* Compact 3-Metric Status Strip */}
//           <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5 pt-5 border-t border-white/10">
//             <div className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between">
//               <div>
//                 <div className="text-[11px] text-slate-400 font-medium">Prepaid Credit Wallet</div>
//                 <div className="text-xl font-extrabold text-white mt-0.5">{fmtUsd(walletCents)}</div>
//               </div>
//               <span
//                 className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
//                   agentStatus === 'running'
//                     ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
//                     : 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
//                 }`}
//               >
//                 Agent: {agentStatus === 'running' ? 'Running' : 'Paused'}
//               </span>
//             </div>

//             <div className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between">
//               <div>
//                 <div className="text-[11px] text-slate-400 font-medium">Plan &amp; Stripe Entitlements</div>
//                 <div className="text-xl font-extrabold text-white mt-0.5">
//                   {activeEnts.length >= 3 ? 'Booked Pro' : 'Pay-As-You-Go'}
//                 </div>
//               </div>
//               <span className="text-xs font-semibold text-indigo-300">
//                 {activeEnts.length}/3 Active
//               </span>
//             </div>

//             <div className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between">
//               <div>
//                 <div className="text-[11px] text-slate-400 font-medium">Closed-Won Deals</div>
//                 <div className="text-xl font-extrabold text-white mt-0.5">
//                   ${wonDealsValue.toLocaleString()}
//                 </div>
//               </div>
//               <span className="text-xs font-semibold text-emerald-300">
//                 {grossMargin.toFixed(1)}% Margin
//               </span>
//             </div>
//           </div>
//         </section>

//         {/* ── Clear 5-Step Horizontal Stepper ── */}
//         <nav
//           aria-label="Demo steps"
//           className="grid grid-cols-2 sm:grid-cols-5 gap-2"
//         >
//           {TOUR_STEPS.map((s) => {
//             const isActive = activeStep === s.num
//             const isVisited = visitedSteps.includes(s.num) && !isActive
//             return (
//               <button
//                 key={s.num}
//                 type="button"
//                 onClick={() => goToStep(s.num)}
//                 className={`group rounded-xl p-3 text-left border transition cursor-pointer flex items-center gap-2.5 ${
//                   isActive
//                     ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
//                     : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-indigo-300'
//                 }`}
//               >
//                 <span
//                   className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
//                     isActive
//                       ? 'bg-white text-indigo-600'
//                       : isVisited
//                         ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
//                         : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
//                   }`}
//                 >
//                   {isVisited ? <Check className="w-3.5 h-3.5" /> : s.num}
//                 </span>
//                 <div className="min-w-0">
//                   <div
//                     className={`text-[10px] font-bold uppercase tracking-wider ${
//                       isActive ? 'text-indigo-200' : 'text-slate-400'
//                     }`}
//                   >
//                     Step {s.num}
//                   </div>
//                   <div className="text-xs font-bold truncate">{s.short}</div>
//                 </div>
//               </button>
//             )
//           })}
//         </nav>

//         {/* ── Main Two-Column Workspace: Focused Active Step (Left) + Compact Live Activity (Right) ── */}
//         <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
//           {/* LEFT (8 cols): ONLY the Active Step Card */}
//           <div className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-hidden">
//             {/* Step Header */}
//             <div className="p-5 sm:p-6 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
//               <div className="flex items-center justify-between gap-2">
//                 <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300">
//                   Step {activeStep} of 5
//                 </span>
//                 {data?.user?.stripeCustomerId && (
//                   <span className="text-[11px] font-mono text-slate-400">
//                     {data.user.stripeCustomerId}
//                   </span>
//                 )}
//               </div>
//               <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white">
//                 {currentStepMeta.title}
//               </h2>
//               <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
//                 {currentStepMeta.subtitle}
//               </p>
//             </div>

//             {/* Step Body */}
//             <div className="p-5 sm:p-6 space-y-5">
//               {/* ─────────── STEP 1: FUND WALLET & PRO ─────────── */}
//               {activeStep === 1 && (
//                 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
//                   {/* Card A: Prepaid Credit Grant */}
//                   <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-5 flex flex-col justify-between gap-4">
//                     <div className="space-y-2">
//                       <div className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 dark:text-blue-400">
//                         <Wallet className="w-4 h-4" />
//                         Option A · Prepaid Agent Credits
//                       </div>
//                       <h3 className="text-base font-bold text-slate-900 dark:text-white">
//                         Top Up Stripe Credit Grant
//                       </h3>
//                       <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
//                         Prepaid credits automatically offset monthly metered usage. Try an instant sandbox grant or open live Stripe Embedded Checkout.
//                       </p>
//                     </div>

//                     <div className="space-y-2.5">
//                       <button
//                         type="button"
//                         disabled={Boolean(busyKey)}
//                         onClick={() =>
//                           void callDemoAction(
//                             'bootstrap',
//                             { action: 'bootstrap' },
//                             {
//                               api: 'billing.creditGrants.create ($50.00)',
//                               onSuccess: (r) => ({
//                                 summary: 'Provisioned Stripe Customer, 4-meter subscription & $50 Credit Grant',
//                                 ids: [String(r.customerId ?? ''), String(r.creditGrantId ?? '')],
//                               }),
//                             },
//                           )
//                         }
//                         className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
//                       >
//                         {busyKey === 'bootstrap' ? (
//                           <Loader2 className="w-4 h-4 animate-spin" />
//                         ) : (
//                           <Zap className="w-4 h-4" />
//                         )}
//                         1-Click Instant $50 Sandbox Credit
//                       </button>

//                       <div className="grid grid-cols-2 gap-2">
//                         {[
//                           { cents: 5000, label: 'Checkout $50' },
//                           { cents: 10000, label: 'Checkout $100' },
//                         ].map((pack) => (
//                           <button
//                             key={pack.cents}
//                             type="button"
//                             disabled={Boolean(busyKey)}
//                             onClick={() =>
//                               void openEmbeddedCheckout({
//                                 mode: 'payment',
//                                 amountCents: pack.cents,
//                                 title: `Top Up ${pack.label} Credit Grant`,
//                               })
//                             }
//                             className="py-2 px-3 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 transition flex items-center justify-center gap-1.5 cursor-pointer"
//                           >
//                             <CreditCard className="w-3.5 h-3.5 text-indigo-600" />
//                             {pack.label}
//                           </button>
//                         ))}
//                       </div>
//                     </div>
//                   </div>

//                   {/* Card B: Multi-Currency Pro Plan */}
//                   <div className="rounded-2xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/40 dark:bg-violet-950/20 p-5 flex flex-col justify-between gap-4">
//                     <div className="space-y-2">
//                       <div className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-600 dark:text-violet-400">
//                         <Globe className="w-4 h-4" />
//                         Option B · Multi-Currency Pro Plan
//                       </div>
//                       <h3 className="text-base font-bold text-slate-900 dark:text-white">
//                         Unlock Stripe Entitlements
//                       </h3>
//                       <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
//                         Unlocks Autopilot sending, 200 leads/day, and Multi-ICP agents in 5 native regional currencies with Tax ID support.
//                       </p>

//                       <div className="pt-1">
//                         <label className="block text-[11px] font-semibold text-slate-500 mb-1">
//                           Billing Currency
//                         </label>
//                         <select
//                           value={proCurrency}
//                           onChange={(e) => setProCurrency(e.target.value)}
//                           className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
//                         >
//                           <option value="sgd">Singapore Dollar — S$65 / month</option>
//                           <option value="usd">US Dollar — $49 / month</option>
//                           <option value="eur">Euro — €45 / month</option>
//                           <option value="gbp">British Pound — £39 / month</option>
//                           <option value="inr">Indian Rupee — ₹3,999 / month</option>
//                         </select>
//                       </div>
//                     </div>

//                     <div className="space-y-2">
//                       <button
//                         type="button"
//                         disabled={Boolean(busyKey)}
//                         onClick={() =>
//                           void openEmbeddedCheckout({
//                             mode: 'subscription',
//                             currency: proCurrency,
//                             title: `Subscribe Booked Pro (${proCurrency.toUpperCase()})`,
//                           })
//                         }
//                         className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
//                       >
//                         <CreditCard className="w-4 h-4" />
//                         Open Embedded Pro Checkout ({proCurrency.toUpperCase()})
//                       </button>

//                       <div className="flex items-center justify-between gap-2">
//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={() =>
//                             void callDemoAction(
//                               'activate_pro',
//                               { action: 'activate_pro_entitlements', currency: proCurrency },
//                               {
//                                 api: 'subscriptions.create + entitlements.activeEntitlements.list',
//                                 onSuccess: (r) => ({
//                                   summary: `Activated Pro (${String(r.currency).toUpperCase()}) & unlocked 3 Stripe Entitlements`,
//                                   ids: [String(r.proSubscriptionId ?? '')],
//                                 }),
//                               },
//                             )
//                           }
//                           className="flex-1 py-2 px-3 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 hover:bg-violet-100/50 transition cursor-pointer"
//                         >
//                           Instant Demo Activate
//                         </button>
//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={() => void openPortal()}
//                           className="py-2 px-3 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 transition inline-flex items-center gap-1 cursor-pointer"
//                         >
//                           Portal <ExternalLink className="w-3 h-3" />
//                         </button>
//                       </div>
//                     </div>
//                   </div>
//                 </div>
//               )}

//               {/* ─────────── STEP 2: BILL OUTCOMES (4 GRADUATED METERS) ─────────── */}
//               {activeStep === 2 && (
//                 <div className="space-y-4">
//                   <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
//                     {[
//                       {
//                         type: 'lead_researched' as const,
//                         title: '1. Lead Researched',
//                         price: '$0.05',
//                         tierHint: 'Drops to $0.03 at volume · PII Escrowed',
//                         desc: 'AI finds & scores a matching buyer. Raw email stays masked until reply or buyout.',
//                         btn: 'bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 text-white',
//                       },
//                       {
//                         type: 'contact_unlocked' as const,
//                         title: '2. Unlock Escrowed Contact',
//                         price: '$1.50',
//                         tierHint: 'Drops to $1.00 at volume · Anti-Scraping',
//                         desc: 'Instant 1-click buyout to reveal raw email, company & LinkedIn before a reply.',
//                         btn: 'bg-amber-500 hover:bg-amber-600 text-white',
//                       },
//                       {
//                         type: 'positive_reply' as const,
//                         title: '3. Positive Prospect Reply',
//                         price: '$2.00',
//                         tierHint: 'Drops to $1.50 at volume · Unlocks PII Free',
//                         desc: 'Prospect replies with interest — automatically unlocks full contact details free.',
//                         btn: 'bg-blue-600 hover:bg-blue-700 text-white',
//                       },
//                       {
//                         type: 'meeting_verified' as const,
//                         title: '4. Verified Calendar Meeting',
//                         price: '$25.00',
//                         tierHint: 'Drops to $20.00 at volume · Highest Value',
//                         desc: 'Calendar-confirmed discovery call on your rep’s calendar.',
//                         btn: 'bg-emerald-600 hover:bg-emerald-700 text-white',
//                       },
//                     ].map((item) => (
//                       <div
//                         key={item.type}
//                         className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-4 flex flex-col justify-between gap-3"
//                       >
//                         <div className="space-y-1">
//                           <div className="flex items-center justify-between gap-2">
//                             <span className="text-sm font-bold text-slate-900 dark:text-white">
//                               {item.title}
//                             </span>
//                             <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-300">
//                               {item.price}
//                             </span>
//                           </div>
//                           <p className="text-[11px] font-medium text-slate-500">{item.tierHint}</p>
//                           <p className="text-xs text-slate-600 dark:text-slate-400 pt-1">
//                             {item.desc}
//                           </p>
//                         </div>

//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={() =>
//                             void callDemoAction(
//                               `outcome_${item.type}`,
//                               { action: 'fire_outcome', outcomeType: item.type },
//                               {
//                                 api: `billing.meterEvents.create (booked_${item.type})`,
//                                 onSuccess: (r) => ({
//                                   summary: r.insufficient
//                                     ? 'Paused agent: insufficient prepaid wallet balance!'
//                                     : `Debited ${fmtUsd(Number(r.chargedCents ?? 0))} & synced booked_${item.type} to Stripe`,
//                                   ids: r.outcomeId ? [String(r.outcomeId)] : [],
//                                 }),
//                               },
//                             )
//                           }
//                           className={`w-full py-2.5 px-3.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${item.btn}`}
//                         >
//                           {busyKey === `outcome_${item.type}` ? (
//                             <Loader2 className="w-3.5 h-3.5 animate-spin" />
//                           ) : (
//                             <Zap className="w-3.5 h-3.5" />
//                           )}
//                           Simulate {item.price} Outcome
//                         </button>
//                       </div>
//                     ))}
//                   </div>

//                   {/* Clean Upcoming Invoice Strip */}
//                   <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/50 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
//                     <div className="space-y-0.5">
//                       <div className="font-bold text-slate-900 dark:text-white">
//                         Live Stripe Upcoming Invoice Preview (<code className="font-mono">invoices.createPreview</code>)
//                       </div>
//                       <div className="text-slate-600 dark:text-slate-300">
//                         Metered Subtotal:{' '}
//                         <strong>{fmtUsd(data?.inspector?.upcomingInvoice?.subtotalCents ?? 0)}</strong>{' '}
//                         − Prepaid Credit Applied:{' '}
//                         <strong className="text-emerald-600">
//                           {fmtUsd(data?.inspector?.upcomingInvoice?.creditAppliedCents ?? 0)}
//                         </strong>{' '}
//                         ={' '}
//                         <strong>
//                           Net Card Due: {fmtUsd(data?.inspector?.upcomingInvoice?.amountDueCents ?? 0)}
//                         </strong>
//                       </div>
//                     </div>

//                     <button
//                       type="button"
//                       onClick={() => setShowTierCalc((v) => !v)}
//                       className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
//                     >
//                       {showTierCalc ? 'Hide' : 'Volume Tier Calculator'}
//                       <ChevronDown
//                         className={`w-3.5 h-3.5 transition ${showTierCalc ? 'rotate-180' : ''}`}
//                       />
//                     </button>
//                   </div>

//                   {/* Optional Expandable Volume Calculator & v2 Stream */}
//                   {showTierCalc && (
//                     <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-950/40 text-xs">
//                       <div className="flex flex-wrap items-center justify-between gap-2">
//                         <span className="font-bold">Graduated Volume Discount Simulator</span>
//                         <span>
//                           Est. Monthly Total: <strong className="text-indigo-600">{fmtUsd(tierPreview.graduatedTotal)}</strong>
//                           {tierPreview.savedCents > 0 && (
//                             <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
//                               Saves {fmtUsd(tierPreview.savedCents)}
//                             </span>
//                           )}
//                         </span>
//                       </div>
//                       <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
//                         <label className="space-y-1">
//                           <div className="flex justify-between">
//                             <span>Leads: <strong>{simLeads}</strong></span>
//                             <span>{fmtUsd(tierPreview.leadCents)}</span>
//                           </div>
//                           <input
//                             type="range"
//                             min={0}
//                             max={12000}
//                             step={250}
//                             value={simLeads}
//                             onChange={(e) => setSimLeads(Number(e.target.value))}
//                             className="w-full accent-indigo-600"
//                           />
//                         </label>
//                         <label className="space-y-1">
//                           <div className="flex justify-between">
//                             <span>Replies: <strong>{simReplies}</strong></span>
//                             <span>{fmtUsd(tierPreview.replyCents)}</span>
//                           </div>
//                           <input
//                             type="range"
//                             min={0}
//                             max={300}
//                             step={5}
//                             value={simReplies}
//                             onChange={(e) => setSimReplies(Number(e.target.value))}
//                             className="w-full accent-indigo-600"
//                           />
//                         </label>
//                         <label className="space-y-1">
//                           <div className="flex justify-between">
//                             <span>Meetings: <strong>{simMeetings}</strong></span>
//                             <span>{fmtUsd(tierPreview.meetingCents)}</span>
//                           </div>
//                           <input
//                             type="range"
//                             min={0}
//                             max={60}
//                             step={1}
//                             value={simMeetings}
//                             onChange={(e) => setSimMeetings(Number(e.target.value))}
//                             className="w-full accent-emerald-600"
//                           />
//                         </label>
//                       </div>
//                       <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
//                         <span className="text-slate-500">
//                           {v2Session
//                             ? `v2 Stream Active: ${v2Session.id} (token ${v2Session.tokenPreview})`
//                             : 'Need >1,000 events/sec? Mint a Stripe v2 Meter Event Stream session:'}
//                         </span>
//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={async () => {
//                             const res = await callDemoAction(
//                               'v2_session',
//                               { action: 'mint_v2_session' },
//                               {
//                                 api: 'v2.billing.meterEventSession.create()',
//                                 onSuccess: (r) => ({
//                                   summary: `Minted v2 stream session (${String(r.tokenPreview ?? '')})`,
//                                   ids: [String(r.id ?? '')],
//                                 }),
//                               },
//                             )
//                             if (res) {
//                               setV2Session({
//                                 id: String(res.id),
//                                 expiresAt: String(res.expiresAt),
//                                 tokenPreview: String(res.tokenPreview),
//                               })
//                             }
//                           }}
//                           className="px-3 py-1.5 rounded-lg font-semibold bg-indigo-600 text-white cursor-pointer"
//                         >
//                           Mint v2 Stream Session
//                         </button>
//                       </div>
//                     </div>
//                   )}
//                 </div>
//               )}

//               {/* ─────────── STEP 3: SPEND GUARDRAILS & AUTO-RECHARGE ─────────── */}
//               {activeStep === 3 && (
//                 <div className="space-y-4">
//                   {/* Current Live Agent Banner */}
//                   <div
//                     className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
//                       agentStatus === 'running'
//                         ? 'border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/25 dark:border-emerald-900'
//                         : 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800'
//                     }`}
//                   >
//                     <div className="flex items-center gap-3">
//                       {agentStatus === 'running' ? (
//                         <ShieldCheck className="w-6 h-6 text-emerald-600 shrink-0" />
//                       ) : (
//                         <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />
//                       )}
//                       <div>
//                         <div className="text-sm font-bold text-slate-900 dark:text-white">
//                           Current Agent State:{' '}
//                           <span className="uppercase">{agentStatus}</span>
//                         </div>
//                         <p className="text-xs text-slate-600 dark:text-slate-300">
//                           {agentStatus === 'running'
//                             ? 'Budget check passes on every step. Click Step A below to test an emergency stop.'
//                             : `Paused automatically (${data?.agent?.pausedReason || 'budget cap / payment issue'}). Click Step B to auto-recharge & resume!`}
//                         </p>
//                       </div>
//                     </div>
//                     {agentStatus !== 'running' && (
//                       <button
//                         type="button"
//                         onClick={() => void openPortal('payment_method_update')}
//                         className="text-xs font-bold text-amber-900 dark:text-amber-200 underline cursor-pointer"
//                       >
//                         Update Card in Portal →
//                       </button>
//                     )}
//                   </div>

//                   {/* Clear A -> B Interactive Flow */}
//                   <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
//                     <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 p-5 space-y-3">
//                       <div className="text-xs font-bold uppercase tracking-wider text-rose-600">
//                         Test A · Trigger Automatic Pause
//                       </div>
//                       <h3 className="text-base font-bold text-slate-900 dark:text-white">
//                         Simulate Spend Cap or Card Failure
//                       </h3>
//                       <p className="text-xs text-slate-600 dark:text-slate-400">
//                         Stripe webhooks immediately halt outbound spend so the AI agent can never overrun a customer’s monthly ceiling.
//                       </p>
//                       <div className="space-y-2 pt-1">
//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={() =>
//                             void callDemoAction(
//                               'sim_cap',
//                               { action: 'simulate_cap_stop' },
//                               {
//                                 api: 'webhook: billing.alert.triggered ([CAP])',
//                                 onSuccess: () => ({
//                                   summary: '[CAP] Billing Alert fired — paused agent at 100% monthly budget',
//                                 }),
//                               },
//                             )
//                           }
//                           className="w-full py-2.5 px-4 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
//                         >
//                           <PauseCircle className="w-4 h-4" />
//                           Hit 100% Budget Cap (Pause Agent)
//                         </button>
//                         <button
//                           type="button"
//                           disabled={Boolean(busyKey)}
//                           onClick={() =>
//                             void callDemoAction(
//                               'sim_fail',
//                               { action: 'simulate_payment_failure' },
//                               {
//                                 api: 'webhook: invoice.payment_failed',
//                                 onSuccess: () => ({
//                                   summary: 'Simulated invoice.payment_failed — paused agent until recovery',
//                                 }),
//                               },
//                             )
//                           }
//                           className="w-full py-2 px-3 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-100/50 transition cursor-pointer"
//                         >
//                           Or Simulate Failed Card Invoice
//                         </button>
//                       </div>
//                     </div>

//                     <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-5 flex flex-col justify-between gap-3">
//                       <div className="space-y-2">
//                         <div className="text-xs font-bold uppercase tracking-wider text-emerald-600">
//                           Test B · Autonomous Recovery
//                         </div>
//                         <h3 className="text-base font-bold text-slate-900 dark:text-white">
//                           Off-Session Auto-Recharge (+$20)
//                         </h3>
//                         <p className="text-xs text-slate-600 dark:text-slate-400">
//                           Charges the customer’s saved Visa card off-session (<code className="font-mono">paymentIntents.create</code>), mints a fresh $20 Stripe Credit Grant, and resumes the agent automatically!
//                         </p>
//                       </div>

//                       <button
//                         type="button"
//                         disabled={Boolean(busyKey)}
//                         onClick={() =>
//                           void callDemoAction(
//                             'auto_recharge',
//                             { action: 'auto_recharge', amountCents: 2000 },
//                             {
//                               api: 'paymentIntents.create (off_session) + creditGrants.create',
//                               onSuccess: (r) => ({
//                                 summary: 'Charged saved Visa $20 off-session, minted CreditGrant & resumed agent!',
//                                 ids: [String(r.paymentIntentId ?? ''), String(r.creditGrantId ?? '')],
//                               }),
//                             },
//                           )
//                         }
//                         className="w-full py-3 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
//                       >
//                         {busyKey === 'auto_recharge' ? (
//                           <Loader2 className="w-4 h-4 animate-spin" />
//                         ) : (
//                           <CheckCircle2 className="w-4 h-4" />
//                         )}
//                         Auto-Recharge +$20 &amp; Resume Agent
//                       </button>
//                     </div>
//                   </div>
//                 </div>
//               )}

//               {/* ─────────── STEP 4: CLOSE THE DEAL (PAYMENT LINKS & QUOTES) ─────────── */}
//               {activeStep === 4 && (
//                 <div className="space-y-4">
//                   <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
//                     <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
//                       1. Generate a Buyer Stripe Payment Link &amp; Finalized B2B Quote
//                     </div>
//                     <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
//                       <input
//                         type="text"
//                         value={dealTitle}
//                         onChange={(e) => setDealTitle(e.target.value)}
//                         placeholder="Deal title"
//                         className="sm:col-span-6 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs"
//                       />
//                       <input
//                         type="number"
//                         min={10}
//                         value={dealAmountUsd}
//                         onChange={(e) => setDealAmountUsd(Number(e.target.value))}
//                         className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs"
//                       />
//                       <select
//                         value={dealCurrency}
//                         onChange={(e) => setDealCurrency(e.target.value)}
//                         className="sm:col-span-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2.5 text-xs font-semibold uppercase"
//                       >
//                         <option value="usd">USD</option>
//                         <option value="sgd">SGD</option>
//                         <option value="eur">EUR</option>
//                         <option value="inr">INR</option>
//                       </select>
//                       <button
//                         type="button"
//                         disabled={Boolean(busyKey)}
//                         onClick={() => void handleGenerateDealLink()}
//                         className="sm:col-span-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-2.5 flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
//                       >
//                         {busyKey === 'deal_link' ? (
//                           <Loader2 className="w-3.5 h-3.5 animate-spin" />
//                         ) : (
//                           <ArrowUpRight className="w-3.5 h-3.5" />
//                         )}
//                         Create
//                       </button>
//                     </div>

//                     {latestDealArtifact && (
//                       <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
//                         <div className="min-w-0">
//                           <div className="font-bold text-emerald-900 dark:text-emerald-200">
//                             Live Payment Link &amp; Quote Ready!
//                           </div>
//                           <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300 truncate max-w-md">
//                             {latestDealArtifact.url}
//                           </div>
//                         </div>
//                         <div className="flex items-center gap-2">
//                           <button
//                             type="button"
//                             onClick={() => {
//                               void navigator.clipboard?.writeText(latestDealArtifact.url)
//                               setCopiedUrl(true)
//                               setTimeout(() => setCopiedUrl(false), 1800)
//                             }}
//                             className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-semibold cursor-pointer"
//                           >
//                             <Copy className="w-3 h-3" />
//                             {copiedUrl ? 'Copied' : 'Copy'}
//                           </button>
//                           <a
//                             href={latestDealArtifact.url}
//                             target="_blank"
//                             rel="noopener noreferrer"
//                             className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
//                           >
//                             Open Checkout <ExternalLink className="w-3 h-3" />
//                           </a>
//                         </div>
//                       </div>
//                     )}
//                   </div>

//                   {/* CRM Pipeline Deals */}
//                   <div className="space-y-2">
//                     <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
//                       2. Simulate Buyer Completing Payment → Auto-Close CRM Deal
//                     </div>
//                     <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
//                       {(data?.deals ?? []).slice(0, 4).map((deal) => (
//                         <div
//                           key={deal.id}
//                           className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex items-center justify-between gap-2"
//                         >
//                           <div className="min-w-0">
//                             <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
//                               {deal.title}
//                             </div>
//                             <div className="text-[11px] text-slate-500">
//                               {deal.currency.toUpperCase()} {(deal.value ?? 0).toLocaleString()} ·{' '}
//                               {deal.stageName}
//                             </div>
//                           </div>
//                           {deal.status === 'won' ? (
//                             <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 shrink-0">
//                               Closed Won ✓
//                             </span>
//                           ) : (
//                             <button
//                               type="button"
//                               disabled={Boolean(busyKey)}
//                               onClick={() =>
//                                 void callDemoAction(
//                                   `won_${deal.id}`,
//                                   {
//                                     action: 'mark_deal_won',
//                                     dealId: deal.id,
//                                     amountCents: Math.round((deal.value ?? 2500) * 100),
//                                     currency: deal.currency,
//                                   },
//                                   {
//                                     api: 'webhook: checkout.session.completed',
//                                     onSuccess: () => ({
//                                       summary: `Marked "${deal.title}" Closed Won!`,
//                                       ids: [deal.id],
//                                     }),
//                                   },
//                                 )
//                               }
//                               className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shrink-0 cursor-pointer"
//                             >
//                               Mark Paid → Won
//                             </button>
//                           )}
//                         </div>
//                       ))}
//                     </div>
//                   </div>
//                 </div>
//               )}

//               {/* ─────────── STEP 5: REFUNDS, 30-DAY TEST CLOCK & MCP ─────────── */}
//               {activeStep === 5 && (
//                 <div className="space-y-4">
//                   {/* Clean 3-Tab Sub-Selector */}
//                   <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 gap-1">
//                     {[
//                       { id: 'refund' as const, label: '1. No-Show Refund' },
//                       { id: 'clock' as const, label: '2. 30-Day Invoice Proof' },
//                       { id: 'mcp' as const, label: '3. AI Agent MCP Tools' },
//                     ].map((tab) => (
//                       <button
//                         key={tab.id}
//                         type="button"
//                         onClick={() => setStep5Tab(tab.id)}
//                         className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
//                           step5Tab === tab.id
//                             ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-300 shadow-2xs'
//                             : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
//                         }`}
//                       >
//                         {tab.label}
//                       </button>
//                     ))}
//                   </div>

//                   {step5Tab === 'refund' && (
//                     <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
//                       <p className="text-xs text-slate-600 dark:text-slate-300">
//                         If a prospect doesn’t show up, click <strong>Dispute &amp; Refund</strong> below — Booked cancels the Stripe Billing Meter event (<code className="font-mono">meterEventAdjustments.create</code>) and restores the credits immediately.
//                       </p>
//                       {refundableOutcomes.length === 0 ? (
//                         <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-500 flex items-center justify-between">
//                           <span>No charged outcomes yet — simulate one in Step 2 first!</span>
//                           <button
//                             type="button"
//                             onClick={() => goToStep(2)}
//                             className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold cursor-pointer"
//                           >
//                             Go to Step 2 →
//                           </button>
//                         </div>
//                       ) : (
//                         <div className="space-y-2">
//                           {refundableOutcomes.slice(0, 4).map((o) => (
//                             <div
//                               key={o.id}
//                               className="rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
//                             >
//                               <div>
//                                 <span className="font-bold text-slate-900 dark:text-white">
//                                   {o.type.replace(/_/g, ' ')}
//                                 </span>{' '}
//                                 · <span className="font-semibold text-indigo-600">{fmtUsd(o.amountCents)}</span>
//                               </div>
//                               <button
//                                 type="button"
//                                 disabled={Boolean(busyKey)}
//                                 onClick={() => void handleRefundOutcome(o.id)}
//                                 className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
//                               >
//                                 <RotateCcw className="w-3 h-3" />
//                                 Dispute &amp; Refund
//                               </button>
//                             </div>
//                           ))}
//                         </div>
//                       )}
//                     </div>
//                   )}

//                   {step5Tab === 'clock' && (
//                     <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
//                       <p className="text-xs text-slate-600 dark:text-slate-300">
//                         Creates an isolated <strong>Stripe Test Clock</strong>, streams 450 leads + 12 replies + 3 meetings, advances time by <strong>+30 days</strong>, and generates a real finalized Stripe Invoice (~20–35s).
//                       </p>
//                       <button
//                         type="button"
//                         disabled={Boolean(busyKey)}
//                         onClick={() => void handleRunTestClock()}
//                         className="py-2.5 px-4 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
//                       >
//                         {busyKey === 'test_clock' ? (
//                           <>
//                             <Loader2 className="w-4 h-4 animate-spin" />
//                             Advancing 30-Day Stripe Test Clock…
//                           </>
//                         ) : (
//                           <>
//                             <Clock className="w-4 h-4" />
//                             Fast-Forward 30 Days &amp; Finalize Invoice
//                           </>
//                         )}
//                       </button>

//                       {clockResult && (
//                         <div className="rounded-xl border border-teal-200 bg-teal-50 dark:bg-teal-950/30 p-3.5 space-y-1.5 text-xs">
//                           <div className="font-bold text-teal-900 dark:text-teal-200">
//                             Invoice {clockResult.invoiceId} ({clockResult.invoiceStatus})
//                           </div>
//                           <div className="text-teal-800 dark:text-teal-300">
//                             Subtotal: <strong>{fmtUsd(clockResult.subtotalCents)}</strong> · Credit Applied:{' '}
//                             <strong>-{fmtUsd(clockResult.creditAppliedCents)}</strong> · Net Paid:{' '}
//                             <strong>{fmtUsd(clockResult.amountPaidCents)}</strong>
//                           </div>
//                           {clockResult.hostedInvoiceUrl && (
//                             <a
//                               href={clockResult.hostedInvoiceUrl}
//                               target="_blank"
//                               rel="noopener noreferrer"
//                               className="inline-flex items-center gap-1 font-bold text-teal-700 underline"
//                             >
//                               Open Hosted Stripe Invoice <ExternalLink className="w-3 h-3" />
//                             </a>
//                           )}
//                         </div>
//                       )}
//                     </div>
//                   )}

//                   {step5Tab === 'mcp' && (
//                     <div className="rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
//                       <div className="flex flex-wrap items-center justify-between gap-2">
//                         <p className="text-xs text-slate-600 dark:text-slate-300">
//                           External AI agents (Claude, Cursor, OpenAI) query budgets and generate buyer payment links directly via <code className="font-mono">/api/mcp</code>:
//                         </p>
//                         {data?.inspector?.creditSummary && (
//                           <span
//                             className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
//                               data.inspector.creditSummary.inSync
//                                 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
//                                 : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
//                             }`}
//                           >
//                             <CheckCircle2 className="w-3 h-3" />
//                             {data.inspector.creditSummary.inSync
//                               ? `Wallet & Stripe Synced${data.inspector.creditSummary.sandboxCreditGrantCents ? ` (+${fmtUsd(data.inspector.creditSummary.sandboxCreditGrantCents)} sandbox seed)` : ''}`
//                               : 'Reconciling Wallet'}
//                           </span>
//                         )}
//                       </div>
//                       <div className="flex flex-wrap gap-2">
//                         {[
//                           { name: 'stripe_get_credit_budget', label: 'Get Credit Budget' },
//                           { name: 'stripe_preview_upcoming_invoice', label: 'Preview Invoice' },
//                           { name: 'stripe_create_deal_payment_link', label: 'Create Deal Link' },
//                         ].map((t) => (
//                           <button
//                             key={t.name}
//                             type="button"
//                             disabled={Boolean(busyKey)}
//                             onClick={() => void handleRunMcpTool(t.name)}
//                             className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
//                               activeMcpTool === t.name
//                                 ? 'bg-indigo-600 text-white border-indigo-600'
//                                 : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
//                             }`}
//                           >
//                             {t.label}
//                           </button>
//                         ))}
//                       </div>
//                       <pre className="rounded-xl bg-slate-950 text-emerald-300 p-3.5 text-[11px] font-mono overflow-x-auto max-h-48">
//                         {mcpOutput || '// Click any MCP tool above to view the live JSON-RPC response'}
//                       </pre>
//                     </div>
//                   )}
//                 </div>
//               )}
//             </div>

//             {/* Clear Step Footer Navigation ("← Previous" / "Next Step →") */}
//             <div className="px-5 sm:px-6 py-4 bg-slate-50/80 dark:bg-slate-950/50 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
//               <button
//                 type="button"
//                 disabled={activeStep === 1}
//                 onClick={() => goToStep(activeStep - 1)}
//                 className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
//               >
//                 <ArrowLeft className="w-3.5 h-3.5" />
//                 Previous
//               </button>

//               <span className="text-[11px] text-slate-400 hidden sm:inline">
//                 Every click runs live against Stripe Test Sandbox
//               </span>

//               {activeStep < 5 ? (
//                 <button
//                   type="button"
//                   onClick={() => goToStep(activeStep + 1)}
//                   className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition cursor-pointer"
//                 >
//                   Next: {TOUR_STEPS[activeStep].short}
//                   <ArrowRight className="w-3.5 h-3.5" />
//                 </button>
//               ) : (
//                 <Link
//                   href="/booked"
//                   className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition"
//                 >
//                   Open Full Agent App (/booked)
//                   <ArrowRight className="w-3.5 h-3.5" />
//                 </Link>
//               )}
//             </div>
//           </div>

//           {/* RIGHT (4 cols): ONE Calm, Tabbed Live Stripe Activity Console */}
//           <aside className="lg:col-span-4 space-y-3 lg:sticky lg:top-20">
//             <div className="rounded-2xl border border-slate-800 bg-slate-950 text-slate-100 p-4 space-y-3 shadow-md">
//               <div className="flex items-center justify-between gap-2">
//                 <div className="inline-flex rounded-lg bg-slate-900 p-0.5 border border-slate-800">
//                   <button
//                     type="button"
//                     onClick={() => setRightTab('stream')}
//                     className={`px-2.5 py-1 rounded-md text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
//                       rightTab === 'stream'
//                         ? 'bg-indigo-600 text-white'
//                         : 'text-slate-400 hover:text-white'
//                     }`}
//                   >
//                     <Terminal className="w-3 h-3" />
//                     Live API Calls
//                   </button>
//                   <button
//                     type="button"
//                     onClick={() => setRightTab('ledger')}
//                     className={`px-2.5 py-1 rounded-md text-xs font-bold transition cursor-pointer ${
//                       rightTab === 'ledger'
//                         ? 'bg-indigo-600 text-white'
//                         : 'text-slate-400 hover:text-white'
//                     }`}
//                   >
//                     Wallet Ledger
//                   </button>
//                 </div>

//                 <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
//                   <Activity className="w-3 h-3" /> Live
//                 </span>
//               </div>

//               {rightTab === 'stream' ? (
//                 <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
//                   {logs.length === 0 ? (
//                     <p className="text-xs text-slate-400 py-8 text-center">
//                       Click any button on the left to watch real Stripe API calls &amp; IDs stream here in real time.
//                     </p>
//                   ) : (
//                     logs.map((log) => (
//                       <div
//                         key={log.id}
//                         className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 space-y-1 text-[11px]"
//                       >
//                         <div className="flex items-center justify-between gap-2">
//                           <span className="font-mono font-semibold text-emerald-300 truncate">
//                             {log.api}
//                           </span>
//                           <span className="text-[10px] text-slate-400 shrink-0">
//                             {log.latencyMs}ms
//                           </span>
//                         </div>
//                         <p className="text-slate-200 leading-snug">{log.summary}</p>
//                         {log.resourceIds.length > 0 && (
//                           <div className="flex flex-wrap gap-1 pt-0.5">
//                             {log.resourceIds.map((id) => (
//                               <span
//                                 key={id}
//                                 className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-indigo-300"
//                               >
//                                 {id}
//                               </span>
//                             ))}
//                           </div>
//                         )}
//                         {log.externalUrl && (
//                           <a
//                             href={log.externalUrl}
//                             target="_blank"
//                             rel="noopener noreferrer"
//                             className="inline-flex items-center gap-1 text-[10px] text-emerald-400 underline"
//                           >
//                             Open Stripe Link <ExternalLink className="w-2.5 h-2.5" />
//                           </a>
//                         )}
//                       </div>
//                     ))
//                   )}
//                 </div>
//               ) : (
//                 <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
//                   {(data?.ledger ?? []).length === 0 ? (
//                     <p className="text-xs text-slate-400 py-8 text-center">
//                       No wallet entries yet.
//                     </p>
//                   ) : (
//                     (data?.ledger ?? []).slice(0, 8).map((entry) => (
//                       <div
//                         key={entry.id}
//                         className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 flex items-center justify-between gap-2 text-xs"
//                       >
//                         <div className="min-w-0">
//                           <div className="font-medium text-slate-200 truncate">
//                             {entry.description}
//                           </div>
//                           <div className="text-[10px] text-slate-500 font-mono">
//                             Bal {fmtUsd(entry.balanceAfterCents)}
//                           </div>
//                         </div>
//                         <span
//                           className={`font-bold shrink-0 ${
//                             entry.amountCents >= 0 ? 'text-emerald-400' : 'text-slate-200'
//                           }`}
//                         >
//                           {entry.amountCents >= 0 ? '+' : ''}
//                           {fmtUsd(entry.amountCents)}
//                         </span>
//                       </div>
//                     ))
//                   )}
//                 </div>
//               )}
//             </div>

//             {/* Subtle Collapsible "20 Stripe APIs Used" Pill (Collapsed by Default!) */}
//             <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
//               <button
//                 type="button"
//                 onClick={() => setShowAllApis((v) => !v)}
//                 className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
//               >
//                 <span className="inline-flex items-center gap-1.5">
//                   <Lock className="w-3.5 h-3.5 text-emerald-600" />
//                   20 Live Stripe APIs Under the Hood
//                 </span>
//                 <ChevronDown
//                   className={`w-3.5 h-3.5 text-slate-400 transition ${showAllApis ? 'rotate-180' : ''}`}
//                 />
//               </button>
//               {showAllApis && (
//                 <div className="flex flex-wrap gap-1.5 pt-3 mt-2.5 border-t border-slate-100 dark:border-slate-800">
//                   {STRIPE_20_APIS.map((api) => (
//                     <span
//                       key={api}
//                       className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
//                     >
//                       ✓ {api}
//                     </span>
//                   ))}
//                 </div>
//               )}
//             </div>
//           </aside>
//         </div>
//       </main>

//       {/* In-App Slide-Over Embedded Stripe Checkout */}
//       {data?.stripePublishableKey && (
//         <EmbeddedCheckoutDrawer
//           open={drawerOpen}
//           publishableKey={data.stripePublishableKey}
//           clientSecret={drawerSecret}
//           sessionId={drawerSessionId}
//           title={drawerTitle}
//           onClose={() => setDrawerOpen(false)}
//           onCompleted={async (completedSessionId) => {
//             setDrawerOpen(false)
//             await fetch('/api/stripe/verify-session', {
//               method: 'POST',
//               headers: { 'Content-Type': 'application/json' },
//               body: JSON.stringify({ sessionId: completedSessionId }),
//             }).catch(() => null)
//             pushLog({
//               api: 'POST /api/stripe/verify-session',
//               summary: 'Verified Embedded Checkout & synced CreditGrant / Entitlements!',
//               resourceIds: [completedSessionId],
//               latencyMs: 120,
//               status: 'ok',
//             })
//             await refresh(true)
//           }}
//         />
//       )}
//     </div>
//   )
// }
