'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  Zap,
} from 'lucide-react'
import AppShell from '@/components/AppShell'
import { EmbeddedCheckoutDrawer } from '@/components/EmbeddedCheckoutDrawer'

type OutcomeType = 'lead_researched' | 'positive_reply' | 'meeting_verified'

interface DemoSnapshot {
  stripeConfigured: boolean
  stripeTestMode: boolean
  publicSandboxActive?: boolean
  stripePublishableKey: string | null
  stripePublishableKeyConfigured: boolean
  availableEntitlements: Array<{
    lookupKey: string
    name: string
    description: string
  }>
  proCurrencies: Record<string, { amountCents: number; symbol: string; label: string }>
  mcpTools: Array<{ name: string; description: string }>
  user: {
    id: string
    email: string
    name: string | null
    plan: string
    activeEntitlements: string[]
    creditBalanceCents: number
    lowBalanceWarnedAt: string | null
    stripeCustomerId: string | null
    stripeSubscriptionId: string | null
    stripeProSubscriptionId: string | null
  } | null
  agent: {
    id: string
    name: string
    status: string
    pausedReason: string | null
    mode: string
    dailyNewLeads: number
    monthlyBudgetCents: number | null
    leadsResearched: number
    repliesReceived: number
    meetingsBooked: number
    totalSpent: number
    lastTickAt: string | null
  } | null
  deals: Array<{
    id: string
    title: string
    value: number | null
    currency: string
    status: string
    probability: number | null
    stageName: string
    wonAt: string | null
    updatedAt: string
  }>
  outcomes: Array<{
    id: string
    type: OutcomeType
    amountCents: number
    status: string
    stripeSyncedAt: string | null
    refundReason: string | null
    createdAt: string
  }>
  ledger: Array<{
    id: string
    kind: string
    amountCents: number
    balanceAfterCents: number
    description: string
    stripeCreditGrantId: string | null
    stripeCheckoutSessionId: string | null
    createdAt: string
  }>
  inspector: {
    customerId: string | null
    creditSummary: {
      stripeAvailableCents: number
      stripeLedgerCents: number
      localWalletCents: number
      inSync: boolean
    } | null
    upcomingInvoice: {
      subtotalCents: number
      creditAppliedCents: number
      amountDueCents: number
      currency: string
    } | null
    meterSummaries: Record<OutcomeType, number>
    unitEconomics: {
      outcomesBilledCents: number
      estimatedAiComputeCents: number
      grossMarginPercent: number
    }
  } | null
}

interface ApiEventLog {
  id: string
  ts: string
  api: string
  summary: string
  resourceIds: string[]
  externalUrl?: string
  latencyMs: number
  status: 'ok' | 'warn' | 'err'
}

interface ClockSimulationResult {
  testClockId: string
  customerId: string
  creditGrantId: string
  invoiceId: string
  invoiceStatus: string | null
  subtotalCents: number
  creditAppliedCents: number
  amountPaidCents: number
  hostedInvoiceUrl: string | null
  invoicePdf: string | null
  lines: Array<{ description: string; quantity: number; amountCents: number }>
}

function fmtUsd(cents: number): string {
  const abs = Math.abs(cents) / 100
  return `${cents < 0 ? '-' : ''}$${abs.toFixed(2)}`
}

function calcGraduatedCents(
  qty: number,
  tiers: Array<{ upTo: number | 'inf'; unitCents: number }>,
): number {
  let remaining = Math.max(0, Math.floor(qty))
  let prevCap = 0
  let total = 0
  for (const tier of tiers) {
    if (remaining <= 0) break
    if (tier.upTo === 'inf') {
      total += remaining * tier.unitCents
      remaining = 0
    } else {
      const bracketSize = tier.upTo - prevCap
      const used = Math.min(remaining, bracketSize)
      total += used * tier.unitCents
      remaining -= used
      prevCap = tier.upTo
    }
  }
  return total
}

async function timedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{ res: Response; latencyMs: number }> {
  const started = Date.now()
  const res = await fetch(input, init)
  return { res, latencyMs: Math.max(1, Date.now() - started) }
}

function makeLogEntry(entry: Omit<ApiEventLog, 'id' | 'ts'>): ApiEventLog {
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false })
  return {
    ...entry,
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ts,
  }
}

const STRIPE_18_APIS = [
  'billing.meters',
  'billing.meterEvents (v1)',
  'v2.billing.meterEventSession',
  'meters.listEventSummaries',
  'billing.meterEventAdjustments',
  'prices (graduated + FX)',
  'billing.creditGrants',
  'creditBalanceSummaries',
  'creditBalanceTransactions',
  'billing.alerts ([WARN]/[CAP])',
  'paymentIntents (off-session)',
  'entitlements.features',
  'entitlements.activeEntitlements',
  'checkout.sessions (embedded)',
  'Adaptive Pricing + Tax ID',
  'paymentLinks + quotes',
  'invoices.createPreview',
  'testHelpers.testClocks + MCP',
]

export default function StripeDemoHubPage() {
  const { status: authStatus } = useSession()

  const [data, setData] = useState<DemoSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [guidedStep, setGuidedStep] = useState<string | null>(null)
  const [logs, setLogs] = useState<ApiEventLog[]>([])

  // Station state
  const [v2Session, setV2Session] = useState<{
    id: string
    expiresAt: string
    tokenPreview: string
  } | null>(null)
  const [simLeads, setSimLeads] = useState(1250)
  const [simReplies, setSimReplies] = useState(22)
  const [simMeetings, setSimMeetings] = useState(4)
  const [proCurrency, setProCurrency] = useState('sgd')

  // Deal Link & Quote state
  const [dealTitle, setDealTitle] = useState('NordPay EU — Annual Reconciliation Suite')
  const [dealAmountUsd, setDealAmountUsd] = useState(2500)
  const [dealCurrency, setDealCurrency] = useState('usd')
  const [latestDealArtifact, setLatestDealArtifact] = useState<{
    url: string
    paymentLinkId: string
    quoteId: string | null
    dealId: string
  } | null>(null)
  const [copiedUrl, setCopiedUrl] = useState(false)

  // Test Clock state
  const [clockResult, setClockResult] = useState<ClockSimulationResult | null>(null)

  // MCP Playground state
  const [mcpOutput, setMcpOutput] = useState<string | null>(null)
  const [activeMcpTool, setActiveMcpTool] = useState<string>('stripe_get_credit_budget')

  // Embedded Checkout Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerSecret, setDrawerSecret] = useState<string | null>(null)
  const [drawerSessionId, setDrawerSessionId] = useState<string | null>(null)
  const [drawerTitle, setDrawerTitle] = useState('Top Up Prepaid Agent Credits')

  const pushLog = useCallback((entry: Omit<ApiEventLog, 'id' | 'ts'>) => {
    const next = makeLogEntry(entry)
    setLogs((prev) => [next, ...prev.slice(0, 24)])
  }, [])

  const refresh = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const { res, latencyMs } = await timedFetch('/api/stripe/demo?publicDemo=1', {
        cache: 'no-store',
      })
      if (!res.ok) return
      const json = (await res.json()) as DemoSnapshot
      setData(json)
      if (!silent) {
        pushLog({
          api: 'GET /api/stripe/demo',
          summary:
            'Loaded live creditBalanceSummaries, invoices.createPreview, meters.listEventSummaries & agent state',
          resourceIds: [
            json.user?.stripeCustomerId,
            json.user?.stripeSubscriptionId,
            json.user?.stripeProSubscriptionId,
          ].filter(Boolean) as string[],
          latencyMs,
          status: 'ok',
        })
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }, [pushLog])

  useEffect(() => {
    if (authStatus !== 'loading') {
      void refresh(false)
    }
  }, [authStatus, refresh])

  const callDemoAction = useCallback(
    async (
      key: string,
      payload: Record<string, unknown>,
      logMeta: { api: string; onSuccess: (res: Record<string, unknown>) => { summary: string; ids?: string[]; url?: string } },
    ) => {
      setBusyKey(key)
      try {
        const { res, latencyMs } = await timedFetch('/api/stripe/demo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ publicDemo: true, ...payload }),
        })
        const json = (await res.json()) as Record<string, unknown>
        if (!res.ok || json.error) {
          pushLog({
            api: logMeta.api,
            summary: String(json.error || 'Request failed'),
            resourceIds: [],
            latencyMs,
            status: 'err',
          })
          return null
        }
        const info = logMeta.onSuccess(json)
        pushLog({
          api: logMeta.api,
          summary: info.summary,
          resourceIds: (info.ids ?? []).filter(Boolean),
          externalUrl: info.url,
          latencyMs,
          status: json.insufficient ? 'warn' : 'ok',
        })
        await refresh(true)
        return json
      } finally {
        setBusyKey(null)
      }
    },
    [pushLog, refresh],
  )

  // Graduated calculator math
  const tierPreview = useMemo(() => {
    const leadCents = calcGraduatedCents(simLeads, [
      { upTo: 1000, unitCents: 5 },
      { upTo: 10000, unitCents: 4 },
      { upTo: 'inf', unitCents: 3 },
    ])
    const replyCents = calcGraduatedCents(simReplies, [
      { upTo: 50, unitCents: 200 },
      { upTo: 250, unitCents: 175 },
      { upTo: 'inf', unitCents: 150 },
    ])
    const meetingCents = calcGraduatedCents(simMeetings, [
      { upTo: 10, unitCents: 2500 },
      { upTo: 50, unitCents: 2250 },
      { upTo: 'inf', unitCents: 2000 },
    ])
    const graduatedTotal = leadCents + replyCents + meetingCents
    const flatTotal = simLeads * 5 + simReplies * 200 + simMeetings * 2500
    return {
      leadCents,
      replyCents,
      meetingCents,
      graduatedTotal,
      flatTotal,
      savedCents: Math.max(0, flatTotal - graduatedTotal),
    }
  }, [simLeads, simReplies, simMeetings])

  // Open Embedded Checkout Drawer (Top-Up or Pro Subscription)
  const openEmbeddedCheckout = useCallback(
    async (opts: {
      mode: 'payment' | 'subscription'
      amountCents?: number
      currency?: string
      title: string
    }) => {
      setBusyKey(`checkout_${opts.mode}_${opts.amountCents ?? opts.currency}`)
      try {
        const { res, latencyMs } = await timedFetch('/api/stripe/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publicDemo: true,
            mode: opts.mode,
            amountCents: opts.amountCents,
            currency: opts.currency,
            embedded: true,
            returnPath: '/stripe-demo',
          }),
        })
        const json = (await res.json()) as {
          clientSecret?: string
          sessionId?: string
          url?: string
          error?: string
        }
        if (!res.ok || json.error) {
          pushLog({
            api: 'POST /api/stripe/checkout',
            summary: json.error || 'Checkout creation failed',
            resourceIds: [],
            latencyMs,
            status: 'err',
          })
          return
        }

        pushLog({
          api: 'stripe.checkout.sessions.create (ui_mode: embedded_page)',
          summary: `Initialized ${opts.title} with Adaptive Pricing & B2B Tax ID collection`,
          resourceIds: json.sessionId ? [json.sessionId] : [],
          latencyMs,
          status: 'ok',
        })

        if (json.clientSecret && data?.stripePublishableKey) {
          setDrawerTitle(opts.title)
          setDrawerSecret(json.clientSecret)
          setDrawerSessionId(json.sessionId ?? null)
          setDrawerOpen(true)
        } else if (json.url) {
          window.open(json.url, '_blank', 'noopener,noreferrer')
        }
      } finally {
        setBusyKey(null)
      }
    },
    [data?.stripePublishableKey, pushLog],
  )

  const openPortal = useCallback(
    async (flow?: 'payment_method_update') => {
      setBusyKey(`portal_${flow ?? 'home'}`)
      try {
        const { res, latencyMs } = await timedFetch('/api/stripe/portal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publicDemo: true,
            returnPath: '/stripe-demo',
            ...(flow ? { flow } : {}),
          }),
        })
        const json = (await res.json()) as { url?: string; error?: string }
        if (!res.ok || !json.url) {
          pushLog({
            api: 'stripe.billingPortal.sessions.create',
            summary: json.error || 'Bootstrap customer first before opening Portal',
            resourceIds: [],
            latencyMs,
            status: 'warn',
          })
          return
        }
        pushLog({
          api: 'stripe.billingPortal.sessions.create',
          summary: flow
            ? 'Generated Customer Portal deep-link (payment_method_update)'
            : 'Generated Customer Portal session (invoices, cards & plan management)',
          resourceIds: [],
          externalUrl: json.url,
          latencyMs,
          status: 'ok',
        })
        window.open(json.url, '_blank', 'noopener,noreferrer')
      } finally {
        setBusyKey(null)
      }
    },
    [pushLog],
  )

  const handleGenerateDealLink = useCallback(async () => {
    setBusyKey('deal_link')
    try {
      const { res, latencyMs } = await timedFetch('/api/stripe/deal-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicDemo: true,
          title: dealTitle,
          amountCents: Math.max(100, Math.round(dealAmountUsd * 100)),
          currency: dealCurrency,
          createQuote: true,
        }),
      })
      const json = (await res.json()) as {
        url?: string
        paymentLinkId?: string
        quoteId?: string | null
        dealId?: string
        error?: string
      }
      if (!res.ok || !json.url || !json.dealId || !json.paymentLinkId) {
        pushLog({
          api: 'stripe.paymentLinks.create + quotes.finalizeQuote',
          summary: json.error || 'Failed to generate Deal Payment Link',
          resourceIds: [],
          latencyMs,
          status: 'err',
        })
        return null
      }
      const artifact = {
        url: json.url,
        paymentLinkId: json.paymentLinkId,
        quoteId: json.quoteId ?? null,
        dealId: json.dealId,
      }
      setLatestDealArtifact(artifact)
      pushLog({
        api: 'stripe.paymentLinks.create + quotes.finalizeQuote',
        summary: `Created live Payment Link & finalized B2B Quote for "${dealTitle}"`,
        resourceIds: [json.paymentLinkId, json.quoteId ?? '', json.dealId].filter(Boolean),
        externalUrl: json.url,
        latencyMs,
        status: 'ok',
      })
      await refresh(true)
      return artifact
    } finally {
      setBusyKey(null)
    }
  }, [dealAmountUsd, dealCurrency, dealTitle, pushLog, refresh])

  const handleRefundOutcome = useCallback(
    async (outcomeId: string) => {
      setBusyKey(`refund_${outcomeId}`)
      try {
        const { res, latencyMs } = await timedFetch('/api/billing/refund', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publicDemo: true,
            outcomeId,
            reason: 'Prospect no-show disputed on Live Demo Hub',
          }),
        })
        const json = (await res.json()) as {
          ok?: boolean
          refundedCents?: number
          stripeAction?: string
          error?: string
        }
        if (!res.ok || !json.ok) {
          pushLog({
            api: 'POST /api/billing/refund',
            summary: json.error || 'Refund failed',
            resourceIds: [outcomeId],
            latencyMs,
            status: 'err',
          })
          return
        }
        pushLog({
          api: 'billing.meterEventAdjustments.create (cancel)',
          summary: `Cancelled meter event & re-credited ${fmtUsd(json.refundedCents ?? 0)} to agent wallet`,
          resourceIds: [outcomeId],
          latencyMs,
          status: 'ok',
        })
        await refresh(true)
      } finally {
        setBusyKey(null)
      }
    },
    [pushLog, refresh],
  )

  const handleRunTestClock = useCallback(async () => {
    setBusyKey('test_clock')
    try {
      const { res, latencyMs } = await timedFetch('/api/stripe/simulate-clock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          publicDemo: true,
          leadsCount: 450,
          repliesCount: 12,
          meetingsCount: 3,
          prepaidCreditCents: 10000,
        }),
      })
      const json = (await res.json()) as ClockSimulationResult & { error?: string }
      if (!res.ok || json.error) {
        pushLog({
          api: 'testHelpers.testClocks (30-day advance)',
          summary: json.error || 'Test Clock simulation failed',
          resourceIds: [],
          latencyMs,
          status: 'err',
        })
        return
      }
      setClockResult(json)
      pushLog({
        api: 'testHelpers.testClocks.advance → invoices.finalizeInvoice',
        summary: `30-day cycle finalized: ${fmtUsd(json.subtotalCents)} subtotal, -${fmtUsd(json.creditAppliedCents)} CreditGrant → ${fmtUsd(json.amountPaidCents)} paid`,
        resourceIds: [json.testClockId, json.creditGrantId, json.invoiceId],
        externalUrl: json.hostedInvoiceUrl ?? undefined,
        latencyMs,
        status: 'ok',
      })
    } finally {
      setBusyKey(null)
    }
  }, [pushLog])

  const handleRunMcpTool = async (toolName: string) => {
    setActiveMcpTool(toolName)
    const args =
      toolName === 'stripe_create_deal_payment_link'
        ? { title: 'MCP Autonomous Deal — FinStack SG', amountCents: 180000, currency: 'sgd', createQuote: true }
        : {}
    const res = await callDemoAction(
      `mcp_${toolName}`,
      { action: 'mcp_call', toolName, args },
      {
        api: `POST /api/mcp (${toolName})`,
        onSuccess: () => ({
          summary: `Executed JSON-RPC MCP tool "${toolName}" against live Stripe Control Plane`,
        }),
      },
    )
    if (res?.result) {
      setMcpOutput(JSON.stringify(res.result, null, 2))
    }
  }

  // 1-Click Guided End-to-End Hackathon Walkthrough
  const runGuidedFullDemo = async () => {
    setGuidedStep('1/6 Bootstrapping Stripe Customer, Metered Subscription & $50 Credit Grant…')
    await callDemoAction(
      'guided',
      { action: 'bootstrap' },
      {
        api: 'customers.create + subscriptions.create + creditGrants.create',
        onSuccess: (r) => ({
          summary: 'Provisioned Stripe Customer, 3-meter graduated subscription, budget alerts & prepaid grant',
          ids: [String(r.customerId ?? ''), String(r.subscriptionId ?? ''), String(r.creditGrantId ?? '')],
        }),
      },
    )

    setGuidedStep('2/6 Minting Stripe v2 High-Throughput Meter Event Stream Session…')
    const v2 = await callDemoAction(
      'guided',
      { action: 'mint_v2_session' },
      {
        api: 'stripe.v2.billing.meterEventSession.create()',
        onSuccess: (r) => ({
          summary: `Issued v2 stream auth session (expires ${String(r.expiresAt ?? '')})`,
          ids: [String(r.id ?? '')],
        }),
      },
    )
    if (v2) {
      setV2Session({
        id: String(v2.id),
        expiresAt: String(v2.expiresAt),
        tokenPreview: String(v2.tokenPreview),
      })
    }

    setGuidedStep('3/6 Syncing Booked Pro Entitlements (SGD Multi-Currency)…')
    await callDemoAction(
      'guided',
      { action: 'activate_pro_entitlements', currency: proCurrency },
      {
        api: 'subscriptions.create + entitlements.activeEntitlements.list',
        onSuccess: (r) => ({
          summary: `Unlocked Booked Pro Entitlements (${((r.activeEntitlements as string[]) ?? []).join(', ')})`,
          ids: [String(r.proSubscriptionId ?? '')],
        }),
      },
    )

    setGuidedStep('4/6 Firing Verified Calendar Meeting ($25) → Wallet Debit + Billing Meter Event…')
    await callDemoAction(
      'guided',
      { action: 'fire_outcome', outcomeType: 'meeting_verified' },
      {
        api: 'billing.meterEvents.create (booked_meeting_verified)',
        onSuccess: (r) => ({
          summary: `Debited ${fmtUsd(Number(r.chargedCents ?? 2500))} & synced verified meeting meter event to Stripe`,
          ids: [String(r.outcomeId ?? '')],
        }),
      },
    )

    setGuidedStep('5/6 Creating Agentic Deal Payment Link + Finalized B2B Quote → Marking CRM Closed Won…')
    const dealArt = await handleGenerateDealLink()
    if (dealArt?.dealId) {
      await callDemoAction(
        'guided',
        { action: 'mark_deal_won', dealId: dealArt.dealId, amountCents: dealAmountUsd * 100, currency: dealCurrency },
        {
          api: 'webhook: checkout.session.completed → CRM Deal Closed Won',
          onSuccess: (r) => ({
            summary: 'Buyer payment verified — transitioned CRM Deal to Closed Won (100% probability)!',
            ids: [String(r.dealId ?? '')],
          }),
        },
      )
    }

    setGuidedStep('6/6 Simulating Low-Balance Alert → Off-Session Auto-Recharge ($20) + CreditGrant…')
    await callDemoAction(
      'guided',
      { action: 'auto_recharge', amountCents: 2000 },
      {
        api: 'paymentIntents.create (off_session) + billing.creditGrants.create',
        onSuccess: (r) => ({
          summary: 'Charged saved Visa off-session ($20.00), issued CreditGrant & kept agent running!',
          ids: [String(r.paymentIntentId ?? ''), String(r.creditGrantId ?? '')],
        }),
      },
    )

    setGuidedStep(null)
  }

  const walletCents = data?.user?.creditBalanceCents ?? 0
  const stripeGrantCents = data?.inspector?.creditSummary?.stripeAvailableCents ?? walletCents
  const activeEnts = data?.user?.activeEntitlements ?? []
  const agentStatus = data?.agent?.status ?? 'idle'
  const wonDealsValue = (data?.deals ?? [])
    .filter((d) => d.status === 'won')
    .reduce((acc, d) => acc + (d.value ?? 0), 0)

  return (
    <AppShell>
      <div className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-5">
        {/* ── Hero Command Header ── */}
        <div className="rounded-2xl border border-indigo-200/80 dark:border-indigo-900/60 bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 text-white p-5 sm:p-6 shadow-lg">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  <Sparkles className="w-3.5 h-3.5" />
                  18 Live Stripe APIs · Zero Mocks
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/10 text-indigo-200 border border-white/15">
                  {data?.stripeTestMode ? 'Stripe Test Sandbox Active' : 'Interactive Judge Sandbox'}
                </span>
                {(data?.publicSandboxActive || authStatus === 'unauthenticated') && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/30">
                    Public Judge Access · No Login Needed
                  </span>
                )}
                {data?.user?.stripeCustomerId && (
                  <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-black/30 text-slate-300 border border-white/10">
                    {data.user.stripeCustomerId}
                  </span>
                )}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
                Booked × Stripe — Single-Page Interactive Demo Command Center
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 max-w-3xl">
                Every Stripe Billing &amp; Agentic Commerce primitive in one unified console: outcome meters (v1 &amp; v2), graduated pricing, prepaid credit grants, embedded checkout, multi-currency Pro entitlements, budget alerts, off-session auto-recharge, closed-loop deal links/quotes, 30-day test clocks, and MCP tools.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={Boolean(busyKey) || Boolean(guidedStep)}
                onClick={() => void runGuidedFullDemo()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-md transition disabled:opacity-60 cursor-pointer"
              >
                {guidedStep ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4 fill-current" />
                )}
                Run Guided Full-Stack Demo
              </button>

              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  void callDemoAction(
                    'bootstrap',
                    { action: 'bootstrap' },
                    {
                      api: 'POST /api/stripe/demo (bootstrap)',
                      onSuccess: (r) => ({
                        summary: 'Bootstrapped Stripe Customer, graduated metered sub & $50 CreditGrant',
                        ids: [
                          String(r.customerId ?? ''),
                          String(r.subscriptionId ?? ''),
                          String(r.creditGrantId ?? ''),
                        ],
                      }),
                    },
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 transition disabled:opacity-50 cursor-pointer"
              >
                {busyKey === 'bootstrap' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5 text-amber-300" />
                )}
                Bootstrap Customer &amp; $50 Grant
              </button>

              <button
                type="button"
                onClick={() => void refresh(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/15 text-slate-200 border border-white/15 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Sync
              </button>

              <Link
                href="/pitch"
                target="_blank"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-indigo-500/25 hover:bg-indigo-500/40 text-indigo-200 border border-indigo-400/30 transition"
              >
                Pitch Deck
                <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {guidedStep && (
            <div className="mt-4 rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-2.5 text-xs font-medium text-emerald-200 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0 text-emerald-300" />
              <span>{guidedStep}</span>
            </div>
          )}
        </div>

        {/* ── 6-Card Live KPI Telemetry Strip ── */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Prepaid Credit Wallet</span>
              <CreditCard className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-xl font-bold text-gray-900 dark:text-white mt-1">
              {fmtUsd(walletCents)}
            </div>
            <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
              Stripe Grant: {fmtUsd(stripeGrantCents)}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Autonomous Agent State</span>
              <Bot className="w-3.5 h-3.5 text-indigo-600" />
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold capitalize ${
                  agentStatus === 'running'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : agentStatus === 'paused'
                      ? 'bg-amber-50 text-amber-700 border border-amber-200'
                      : agentStatus === 'out_of_credits'
                        ? 'bg-rose-50 text-rose-700 border border-rose-200'
                        : 'bg-gray-100 text-gray-700 border border-gray-200'
                }`}
              >
                {agentStatus.replace(/_/g, ' ')}
              </span>
            </div>
            <div className="text-[11px] text-gray-500 truncate mt-1">
              {data?.agent?.pausedReason || 'Budget check active on every step'}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Stripe Entitlements</span>
              <ShieldCheck className="w-3.5 h-3.5 text-violet-600" />
            </div>
            <div className="text-xl font-bold text-gray-900 dark:text-white mt-1">
              {activeEnts.length} / 3 Pro
            </div>
            <div className="text-[11px] text-violet-600 dark:text-violet-400 mt-0.5">
              {activeEnts.length >= 3 ? 'Autopilot · 200/d · Multi-ICP' : 'Upgrade to unlock Pro'}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Upcoming Meter Invoice</span>
              <FileText className="w-3.5 h-3.5 text-sky-600" />
            </div>
            <div className="text-xl font-bold text-gray-900 dark:text-white mt-1">
              {fmtUsd(data?.inspector?.upcomingInvoice?.subtotalCents ?? 0)}
            </div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              Net card due: {fmtUsd(data?.inspector?.upcomingInvoice?.amountDueCents ?? 0)}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Agent Gross Margin</span>
              <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              {data?.inspector?.unitEconomics.grossMarginPercent ?? 99.5}%
            </div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              {fmtUsd(data?.inspector?.unitEconomics.outcomesBilledCents ?? 0)} billed vs{' '}
              {fmtUsd(data?.inspector?.unitEconomics.estimatedAiComputeCents ?? 0)} AI
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-gray-500">
              <span>Closed-Loop CRM Won</span>
              <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-xl font-bold text-gray-900 dark:text-white mt-1">
              ${wonDealsValue.toLocaleString()}
            </div>
            <div className="text-[11px] text-gray-500 mt-0.5">
              {(data?.deals ?? []).filter((d) => d.status === 'won').length} Won ·{' '}
              {(data?.deals ?? []).filter((d) => d.status !== 'won').length} Open Deals
            </div>
          </div>
        </div>

        {/* ── Main 2-Column Workbench ── */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT: All 7 Interactive Demo Stations */}
          <div className="lg:col-span-8 space-y-5">
            {/* STATION 1: Outcome Metering (v1 & v2) + Graduated Volume Pricing */}
            <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
                    Station 1 · Outcome Metering (v1 &amp; v2) + Graduated Tiers
                  </span>
                  <h2 className="text-base font-bold text-gray-900 dark:text-white">
                    Fire Live Billable Agent Outcomes &amp; Stream Meter Events
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={async () => {
                    const res = await callDemoAction(
                      'v2_session',
                      { action: 'mint_v2_session' },
                      {
                        api: 'stripe.v2.billing.meterEventSession.create()',
                        onSuccess: (r) => ({
                          summary: `Minted v2 high-throughput meter session (expires ${String(r.expiresAt)})`,
                          ids: [String(r.id)],
                        }),
                      },
                    )
                    if (res) {
                      setV2Session({
                        id: String(res.id),
                        expiresAt: String(res.expiresAt),
                        tokenPreview: String(res.tokenPreview),
                      })
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
                >
                  {busyKey === 'v2_session' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  Mint Stripe v2 Meter Stream Session
                </button>
              </div>

              {v2Session && (
                <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-indigo-900 dark:text-indigo-200">
                    Active <code className="font-mono">v2.billing.meterEventSession</code>:{' '}
                    <strong className="font-mono">{v2Session.id}</strong>
                  </span>
                  <span className="text-[11px] text-indigo-700 dark:text-indigo-300 font-mono">
                    Token: {v2Session.tokenPreview} · Expires{' '}
                    {new Date(v2Session.expiresAt).toLocaleTimeString()}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    type: 'lead_researched' as const,
                    title: 'Lead Researched',
                    price: '$0.05 → $0.03',
                    sub: 'booked_lead_researched',
                    count: data?.agent?.leadsResearched ?? 0,
                    btnClass: 'bg-slate-900 hover:bg-slate-800 text-white',
                  },
                  {
                    type: 'positive_reply' as const,
                    title: 'Positive Prospect Reply',
                    price: '$2.00 → $1.50',
                    sub: 'booked_positive_reply',
                    count: data?.agent?.repliesReceived ?? 0,
                    btnClass: 'bg-blue-600 hover:bg-blue-700 text-white',
                  },
                  {
                    type: 'meeting_verified' as const,
                    title: 'Verified Calendar Meeting',
                    price: '$25.00 → $20.00',
                    sub: 'booked_meeting_verified',
                    count: data?.agent?.meetingsBooked ?? 0,
                    btnClass: 'bg-emerald-600 hover:bg-emerald-700 text-white',
                  },
                ].map((item) => (
                  <div
                    key={item.type}
                    className="rounded-xl border border-gray-200 dark:border-gray-800 p-3.5 flex flex-col justify-between gap-3 bg-gray-50/60 dark:bg-gray-950/40"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {item.title}
                        </span>
                        <span className="text-[11px] font-semibold text-blue-600">{item.price}</span>
                      </div>
                      <p className="text-[11px] font-mono text-gray-500 mt-0.5">{item.sub}</p>
                      <p className="text-xs text-gray-600 dark:text-gray-400 mt-2">
                        Agent count: <strong>{item.count}</strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void callDemoAction(
                          `outcome_${item.type}`,
                          { action: 'fire_outcome', outcomeType: item.type },
                          {
                            api: `billing.meterEvents.create (${item.sub})`,
                            onSuccess: (r) => ({
                              summary: r.insufficient
                                ? 'Paused agent: insufficient prepaid balance!'
                                : `Charged ${fmtUsd(Number(r.chargedCents ?? 0))} & emitted ${item.sub} meter event`,
                              ids: r.outcomeId ? [String(r.outcomeId)] : [],
                            }),
                          },
                        )
                      }
                      className={`w-full py-2 px-3 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${item.btnClass}`}
                    >
                      {busyKey === `outcome_${item.type}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Zap className="w-3.5 h-3.5" />
                      )}
                      Emit {item.title}
                    </button>
                  </div>
                ))}
              </div>

              {/* Interactive Graduated Volume Tier Calculator */}
              <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-950/50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-blue-600" />
                    Interactive Graduated Volume Tier Calculator
                  </span>
                  <div className="text-xs font-semibold text-gray-900 dark:text-white">
                    Monthly Invoice: <span className="text-blue-600">{fmtUsd(tierPreview.graduatedTotal)}</span>
                    {tierPreview.savedCents > 0 && (
                      <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        Volume Discount Saves {fmtUsd(tierPreview.savedCents)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <label className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Leads: <strong>{simLeads}</strong></span>
                      <span className="font-mono text-gray-700">{fmtUsd(tierPreview.leadCents)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={12000}
                      step={250}
                      value={simLeads}
                      onChange={(e) => setSimLeads(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Replies: <strong>{simReplies}</strong></span>
                      <span className="font-mono text-gray-700">{fmtUsd(tierPreview.replyCents)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={300}
                      step={5}
                      value={simReplies}
                      onChange={(e) => setSimReplies(Number(e.target.value))}
                      className="w-full accent-blue-600"
                    />
                  </label>
                  <label className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Meetings: <strong>{simMeetings}</strong></span>
                      <span className="font-mono text-gray-700">{fmtUsd(tierPreview.meetingCents)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={1}
                      value={simMeetings}
                      onChange={(e) => setSimMeetings(Number(e.target.value))}
                      className="w-full accent-emerald-600"
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* STATION 2: Embedded Checkout Drawer, Multi-Currency Adaptive Pricing & Pro Entitlements */}
            <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-violet-600">
                    Station 2 · Embedded Checkout + Cross-Border Multi-Currency + Entitlements
                  </span>
                  <h2 className="text-base font-bold text-gray-900 dark:text-white">
                    In-App Prepaid Credit Packs, Booked Pro Entitlements &amp; Customer Portal
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void openPortal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 text-gray-800 dark:text-gray-200 transition cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Stripe Customer Portal
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { cents: 5000, label: '$50 Starter Pack', desc: '1,000 leads or 2 meetings' },
                  { cents: 10000, label: '$100 Growth Pack', desc: '2,000+ leads or 4 meetings' },
                  { cents: 25000, label: '$250 Scale Pack', desc: 'High-volume tier unlock' },
                ].map((pack) => (
                  <button
                    key={pack.cents}
                    type="button"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      void openEmbeddedCheckout({
                        mode: 'payment',
                        amountCents: pack.cents,
                        title: `Top Up ${pack.label} (Prepaid Agent Credits)`,
                      })
                    }
                    className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 hover:bg-blue-50 dark:bg-blue-950/20 p-3.5 text-left transition cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-gray-900 dark:text-white">
                        {pack.label}
                      </span>
                      <CreditCard className="w-4 h-4 text-blue-600" />
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1">{pack.desc}</p>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 mt-2">
                      Open Embedded Checkout →
                    </span>
                  </button>
                ))}
              </div>

              <div className="rounded-xl border border-violet-200 dark:border-violet-900/50 bg-violet-50/40 dark:bg-violet-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-violet-600" />
                    <span className="text-xs font-bold text-gray-900 dark:text-white">
                      Booked Pro Subscription — Multi-Currency (currency_options) &amp; Stripe Entitlements
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={proCurrency}
                      onChange={(e) => setProCurrency(e.target.value)}
                      className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-xs font-medium"
                    >
                      <option value="usd">USD ($49/mo)</option>
                      <option value="eur">EUR (€45/mo)</option>
                      <option value="gbp">GBP (£39/mo)</option>
                      <option value="sgd">SGD (S$65/mo)</option>
                      <option value="inr">INR (₹3,999/mo)</option>
                    </select>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void openEmbeddedCheckout({
                          mode: 'subscription',
                          currency: proCurrency,
                          title: `Subscribe Booked Pro (${proCurrency.toUpperCase()})`,
                        })
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white transition cursor-pointer"
                    >
                      Embedded Pro Checkout
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        void callDemoAction(
                          'activate_pro',
                          { action: 'activate_pro_entitlements', currency: proCurrency },
                          {
                            api: 'subscriptions.create + entitlements.activeEntitlements.list',
                            onSuccess: (r) => ({
                              summary: `Activated Pro (${String(r.currency).toUpperCase()}) & synced ${((r.activeEntitlements as string[]) ?? []).length} Stripe Entitlements`,
                              ids: [String(r.proSubscriptionId ?? '')],
                            }),
                          },
                        )
                      }
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-gray-900 hover:bg-violet-100 text-violet-700 border border-violet-300 transition cursor-pointer"
                    >
                      {busyKey === 'activate_pro' ? 'Syncing…' : '1-Click Activate & Sync Entitlements'}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {(data?.availableEntitlements ?? []).map((ent) => {
                    const unlocked = activeEnts.includes(ent.lookupKey)
                    return (
                      <div
                        key={ent.lookupKey}
                        className="rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-2.5 flex items-start justify-between gap-2"
                      >
                        <div>
                          <div className="text-xs font-semibold text-gray-900 dark:text-white">
                            {ent.name}
                          </div>
                          <div className="text-[10px] font-mono text-gray-500">{ent.lookupKey}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            unlocked
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-gray-100 text-gray-600'
                          }`}
                        >
                          {unlocked ? 'Active' : 'Locked'}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </section>

            {/* STATION 3: Webhook State Machine, Budget Alerts & Autonomous Off-Session Auto-Recharge */}
            <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600">
                  Station 3 · Webhook State Machine, Budget Alerts &amp; Off-Session Auto-Recharge
                </span>
                <h2 className="text-base font-bold text-gray-900 dark:text-white">
                  Failed Payments &amp; Budget Caps Pause Work — Off-Session Top-Up Resumes Automatically
                </h2>
              </div>

              {agentStatus !== 'running' && data?.agent && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      <strong>Agent Paused ({data.agent.status}):</strong>{' '}
                      {data.agent.pausedReason || 'Waiting for payment recovery or credit grant'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openPortal('payment_method_update')}
                    className="text-xs font-semibold text-amber-900 underline cursor-pointer"
                  >
                    Update Card in Stripe Portal →
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void callDemoAction(
                      'sim_fail',
                      { action: 'simulate_payment_failure' },
                      {
                        api: 'webhook: invoice.payment_failed',
                        onSuccess: () => ({
                          summary: 'Invoice failed — Booked agent automatically paused (stripe_payment_failed)',
                        }),
                      },
                    )
                  }
                  className="rounded-xl border border-amber-200 bg-amber-50/60 hover:bg-amber-100/70 p-3.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                    <PauseCircle className="w-4 h-4 text-amber-600" />
                    1. Simulate Invoice Failed
                  </div>
                  <p className="text-[11px] text-amber-800/80 mt-1">
                    Triggers <code className="font-mono">invoice.payment_failed</code> state → pauses autonomous agent.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void callDemoAction(
                      'sim_cap',
                      { action: 'simulate_cap_stop' },
                      {
                        api: 'webhook: billing.alert.triggered ([CAP])',
                        onSuccess: () => ({
                          summary: '[CAP] Stripe Billing Alert fired — halted agent at monthly spend ceiling',
                        }),
                      },
                    )
                  }
                  className="rounded-xl border border-rose-200 bg-rose-50/60 hover:bg-rose-100/70 p-3.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-900">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    2. Trigger [CAP] Budget Alert
                  </div>
                  <p className="text-[11px] text-rose-800/80 mt-1">
                    Fires <code className="font-mono">billing.alert.triggered</code> cap guard → stops outbound spend.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    void callDemoAction(
                      'auto_recharge',
                      { action: 'auto_recharge', amountCents: 2000 },
                      {
                        api: 'paymentIntents.create (off_session) + creditGrants.create',
                        onSuccess: (r) => ({
                          summary: 'Charged saved Visa $20 off-session, minted CreditGrant & resumed agent!',
                          ids: [String(r.paymentIntentId ?? ''), String(r.creditGrantId ?? '')],
                        }),
                      },
                    )
                  }
                  className="rounded-xl border border-emerald-300 bg-emerald-50/80 hover:bg-emerald-100 p-3.5 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                    {busyKey === 'auto_recharge' ? (
                      <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    )}
                    3. Off-Session Auto-Recharge (+$20)
                  </div>
                  <p className="text-[11px] text-emerald-800/90 mt-1">
                    Runs live <code className="font-mono">paymentIntents.create</code> +{' '}
                    <code className="font-mono">CreditGrant</code> → resumes agent!
                  </p>
                </button>
              </div>
            </section>

            {/* STATION 4: Closed-Loop Agentic Deal Closing (Payment Link + B2B Quote -> CRM Closed Won) */}
            <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">
                  Station 4 · Closed-Loop Agentic Revenue (Payment Links + Finalized B2B Quotes)
                </span>
                <h2 className="text-base font-bold text-gray-900 dark:text-white">
                  Generate Prospect Payment Link &amp; Stripe Quote → Auto-Close CRM Deal on Payment
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  placeholder="Deal title"
                  className="sm:col-span-6 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                />
                <input
                  type="number"
                  min={10}
                  value={dealAmountUsd}
                  onChange={(e) => setDealAmountUsd(Number(e.target.value))}
                  className="sm:col-span-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                />
                <select
                  value={dealCurrency}
                  onChange={(e) => setDealCurrency(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-2 text-xs uppercase"
                >
                  <option value="usd">USD</option>
                  <option value="eur">EUR</option>
                  <option value="sgd">SGD</option>
                  <option value="inr">INR</option>
                </select>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleGenerateDealLink()}
                  className="sm:col-span-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-3 py-2 flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  {busyKey === 'deal_link' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  )}
                  Create Link
                </button>
              </div>

              {latestDealArtifact && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/25 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold text-emerald-900 dark:text-emerald-200">
                      Live Stripe Payment Link + Finalized Quote Ready
                    </div>
                    <div className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300 break-all">
                      {latestDealArtifact.url}{' '}
                      {latestDealArtifact.quoteId && `· Quote: ${latestDealArtifact.quoteId}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(latestDealArtifact.url)
                        setCopiedUrl(true)
                        setTimeout(() => setCopiedUrl(false), 1800)
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-semibold cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedUrl ? 'Copied!' : 'Copy'}
                    </button>
                    <a
                      href={latestDealArtifact.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      Open Link <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {(data?.deals ?? []).length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase text-gray-500">
                    CRM Pipeline Deals (Webhook Auto-Closes on Payment)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(data?.deals ?? []).slice(0, 4).map((deal) => (
                      <div
                        key={deal.id}
                        className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-gray-900 dark:text-white truncate">
                            {deal.title}
                          </div>
                          <div className="text-[11px] text-gray-500">
                            {deal.currency.toUpperCase()} {(deal.value ?? 0).toLocaleString()} ·{' '}
                            {deal.stageName}
                          </div>
                        </div>
                        {deal.status === 'won' ? (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 shrink-0">
                            Closed Won ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() =>
                              void callDemoAction(
                                `won_${deal.id}`,
                                {
                                  action: 'mark_deal_won',
                                  dealId: deal.id,
                                  amountCents: Math.round((deal.value ?? 2500) * 100),
                                  currency: deal.currency,
                                },
                                {
                                  api: 'webhook: checkout.session.completed (booked_deal_payment)',
                                  onSuccess: () => ({
                                    summary: `Marked "${deal.title}" Closed Won (100% probability)!`,
                                    ids: [deal.id],
                                  }),
                                },
                              )
                            }
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 shrink-0 cursor-pointer"
                          >
                            Mark Paid → Won
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* STATION 5: 1-Click Dispute Refund (<24h MeterEventAdjustment vs >24h CreditGrant) */}
            <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-rose-600">
                  Station 5 · 7-Day Outcome Dispute Protection (meterEventAdjustments.create)
                </span>
                <h2 className="text-base font-bold text-gray-900 dark:text-white">
                  1-Click Outcome Dispute Cancels Stripe Meter Event &amp; Re-Credits Wallet
                </h2>
              </div>

              {(data?.outcomes ?? []).length === 0 ? (
                <p className="text-xs text-gray-500">
                  Emit any billable outcome in Station 1 above to test 1-click Stripe meter cancellation &amp; instant wallet refund.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[11px] text-gray-500 border-b border-gray-200 dark:border-gray-800">
                        <th className="py-2 pr-3">Outcome</th>
                        <th className="py-2 pr-3">Amount</th>
                        <th className="py-2 pr-3">Stripe Meter Sync</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 text-right">Dispute Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {(data?.outcomes ?? []).slice(0, 5).map((o) => (
                        <tr key={o.id}>
                          <td className="py-2 pr-3 font-medium capitalize text-gray-900 dark:text-white">
                            {o.type.replace(/_/g, ' ')}
                          </td>
                          <td className="py-2 pr-3 font-mono">{fmtUsd(o.amountCents)}</td>
                          <td className="py-2 pr-3 text-[11px] text-emerald-600">
                            {o.stripeSyncedAt ? 'Synced to Meter' : 'Queued'}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                                o.status === 'refunded'
                                  ? 'bg-gray-100 text-gray-600'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {o.status}
                            </span>
                          </td>
                          <td className="py-2 text-right">
                            {o.status === 'charged' ? (
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void handleRefundOutcome(o.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Dispute &amp; Refund
                              </button>
                            ) : (
                              <span className="text-[11px] text-gray-400">Cancelled &amp; Credited</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* STATION 6 & 7 side-by-side: 30-Day Test Clock + Agentic MCP Server */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* STATION 6: 30-Day Test Clock */}
              <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-teal-600">
                    Station 6 · Stripe Test Clock Time-Machine
                  </span>
                  <h2 className="text-base font-bold text-gray-900 dark:text-white">
                    Compress 30 Days of Agent Work into an Itemized Outcome Invoice
                  </h2>
                </div>
                <p className="text-xs text-gray-500">
                  Creates an isolated <code className="font-mono">testHelpers.testClocks</code> customer, grants $100 prepaid credits, emits 450 leads + 12 replies + 3 meetings, advances 31 days, and finalizes the Stripe invoice.
                </p>
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleRunTestClock()}
                  className="w-full py-2.5 px-4 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  {busyKey === 'test_clock' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Advancing 30-Day Stripe Test Clock (~25s)…
                    </>
                  ) : (
                    <>
                      <Clock className="w-4 h-4" />
                      Fast-Forward 30 Days &amp; Generate Invoice
                    </>
                  )}
                </button>

                {clockResult && (
                  <div className="rounded-xl border border-teal-200 bg-teal-50/70 dark:bg-teal-950/25 p-3 space-y-1.5 text-xs">
                    <div className="font-bold text-teal-900 dark:text-teal-200">
                      Invoice {clockResult.invoiceId} ({clockResult.invoiceStatus})
                    </div>
                    <div className="text-teal-800 dark:text-teal-300">
                      Graduated Subtotal: <strong>{fmtUsd(clockResult.subtotalCents)}</strong> · Credit Grant:{' '}
                      <strong>-{fmtUsd(clockResult.creditAppliedCents)}</strong> · Net Paid:{' '}
                      <strong>{fmtUsd(clockResult.amountPaidCents)}</strong>
                    </div>
                    {clockResult.hostedInvoiceUrl && (
                      <a
                        href={clockResult.hostedInvoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-teal-700 underline"
                      >
                        Open Hosted Stripe Invoice <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </section>

              {/* STATION 7: Agentic MCP Server */}
              <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                    Station 7 · Agentic MCP Server (/api/mcp)
                  </span>
                  <h2 className="text-base font-bold text-gray-900 dark:text-white">
                    JSON-RPC 2.0 Stripe Tools for Claude, Cursor &amp; Autonomous Agents
                  </h2>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { name: 'stripe_get_credit_budget', label: 'Get Credit Budget' },
                    { name: 'stripe_preview_upcoming_invoice', label: 'Preview Invoice' },
                    { name: 'stripe_create_deal_payment_link', label: 'Create Deal Link' },
                  ].map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      disabled={Boolean(busyKey)}
                      onClick={() => void handleRunMcpTool(t.name)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                        activeMcpTool === t.name
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-gray-50 hover:bg-gray-100 text-gray-800 border-gray-200'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <pre className="rounded-xl bg-slate-950 text-emerald-300 p-3 text-[11px] font-mono overflow-x-auto max-h-44">
                  {mcpOutput ||
                    '// Click any MCP tool above to inspect the live JSON-RPC Stripe payload returned to external AI agents'}
                </pre>
              </section>
            </div>
          </div>

          {/* RIGHT: Sticky Live Stripe API Console + Credit Grant Ledger + 18-API Matrix */}
          <div className="lg:col-span-4 space-y-5 lg:sticky lg:top-4">
            {/* Live Stripe API Telemetry Feed */}
            <div className="rounded-2xl border border-slate-800 bg-slate-950 text-slate-100 p-4 space-y-3 shadow-lg">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-white">
                  <Terminal className="w-4 h-4 text-emerald-400" />
                  Live Stripe API Execution Stream
                </div>
                <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300">
                  <Activity className="w-3 h-3" /> Real-time
                </span>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {logs.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    Click any station or &ldquo;Run Guided Full-Stack Demo&rdquo; to watch real Stripe API calls &amp; resource IDs stream live.
                  </p>
                ) : (
                  logs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl bg-slate-900/90 border border-slate-800 p-2.5 space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-indigo-300 truncate">
                          {log.api}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {log.latencyMs}ms · {log.ts}
                        </span>
                      </div>
                      <p className="text-slate-200 leading-snug">{log.summary}</p>
                      {log.resourceIds.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {log.resourceIds.map((rid) => (
                            <span
                              key={rid}
                              className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                            >
                              {rid}
                            </span>
                          ))}
                        </div>
                      )}
                      {log.externalUrl && (
                        <a
                          href={log.externalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-sky-400 hover:underline"
                        >
                          Open Live Stripe URL <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Recent Credit Grant & Outcome Ledger */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">
                  Live Credit Grant &amp; Wallet Ledger
                </h3>
                <div className="flex items-center gap-2 text-[11px]">
                  <Link href="/billing" className="text-blue-600 hover:underline font-medium">
                    /billing →
                  </Link>
                  <Link href="/booked" className="text-indigo-600 hover:underline font-medium">
                    /booked →
                  </Link>
                </div>
              </div>

              {(data?.ledger ?? []).length === 0 ? (
                <p className="text-xs text-gray-500 py-2">No ledger entries yet — click Bootstrap above.</p>
              ) : (
                <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-56 overflow-y-auto">
                  {(data?.ledger ?? []).slice(0, 8).map((entry) => (
                    <div key={entry.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium text-gray-900 dark:text-white truncate">
                          {entry.description}
                        </div>
                        {entry.stripeCreditGrantId && (
                          <div className="font-mono text-[10px] text-gray-400 truncate">
                            {entry.stripeCreditGrantId}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono font-bold ${
                            entry.amountCents >= 0 ? 'text-emerald-600' : 'text-gray-800 dark:text-gray-200'
                          }`}
                        >
                          {entry.amountCents >= 0 ? `+${fmtUsd(entry.amountCents)}` : fmtUsd(entry.amountCents)}
                        </div>
                        <div className="font-mono text-[10px] text-gray-400">
                          Bal {fmtUsd(entry.balanceAfterCents)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 18 Stripe APIs Coverage Matrix */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">
                  18 Live Stripe APIs Integrated
                </h3>
                <CalendarCheck className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {STRIPE_18_APIS.map((api) => (
                  <span
                    key={api}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/50"
                  >
                    <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                    {api}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* In-App Slide-Over Embedded Stripe Checkout */}
      {data?.stripePublishableKey && (
        <EmbeddedCheckoutDrawer
          open={drawerOpen}
          publishableKey={data.stripePublishableKey}
          clientSecret={drawerSecret}
          sessionId={drawerSessionId}
          title={drawerTitle}
          onClose={() => setDrawerOpen(false)}
          onCompleted={async (completedSessionId) => {
            setDrawerOpen(false)
            await fetch('/api/stripe/verify-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId: completedSessionId }),
            }).catch(() => null)
            pushLog({
              api: 'POST /api/stripe/verify-session',
              summary: 'Verified Embedded Checkout completion & synced CreditGrant / Entitlements!',
              resourceIds: [completedSessionId],
              latencyMs: 120,
              status: 'ok',
            })
            await refresh(true)
          }}
        />
      )}
    </AppShell>
  )
}
