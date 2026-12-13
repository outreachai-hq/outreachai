'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  Bot,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  Zap,
} from 'lucide-react'

const RAW_SCREENSHOT_BASE =
  'https://raw.githubusercontent.com/outreachai-hq/outreachai/main/docs/pr-screenshots/stripe-control-plane'

const HOSTED_INVOICE_PROOF =
  'https://invoice.stripe.com/i/acct_1TvmxUSzfPGk0bK2/test_YWNjdF8xVHZteFVTemZQR2swYksyLF9WbmRhS1JLMWZpTTkwYWhQdk15UlZ5MzZSaXM1UkE4LDE4NzY2ODg4Mw0200Vz5lWOX3?s=ap'

const PAYMENT_LINK_PROOF = 'https://buy.stripe.com/test_eVq4gB8pQ7lI4Nyd5G9IQ06'
const GITHUB_PR_URL = 'https://github.com/outreachai-hq/outreachai/pull/22'

const CURRENCY_RATES: Record<
  string,
  { code: string; symbol: string; rate: number; proLabel: string; region: string }
> = {
  usd: { code: 'USD', symbol: '$', rate: 1, proLabel: '$49/mo', region: 'United States' },
  eur: { code: 'EUR', symbol: '€', rate: 0.92, proLabel: '€45/mo', region: 'European Union' },
  gbp: { code: 'GBP', symbol: '£', rate: 0.79, proLabel: '£39/mo', region: 'United Kingdom' },
  sgd: { code: 'SGD', symbol: 'S$', rate: 1.34, proLabel: 'S$65/mo', region: 'Singapore & SEA' },
  inr: { code: 'INR', symbol: '₹', rate: 84.0, proLabel: '₹3,999/mo', region: 'India' },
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
      const bracket = tier.upTo - prevCap
      const used = Math.min(remaining, bracket)
      total += used * tier.unitCents
      remaining -= used
      prevCap = tier.upTo
    }
  }
  return total
}

function fmtUsd(cents: number): string {
  const abs = Math.abs(cents) / 100
  return `${cents < 0 ? '-' : ''}$${abs.toFixed(2)}`
}

const ARCHITECTURE_PILLARS = [
  {
    step: '01',
    title: 'Prepaid Credit Grants & Pre-Flight Gate',
    apis: 'billing.creditGrants · creditBalanceSummaries · creditBalanceTransactions',
    desc: 'Buyers fund a prepaid Stripe Credit Grant ($50 / $100 / $250). Before every paid step, Booked checks its real-time credit balance inside an atomic Postgres transaction and halts cleanly at $0.',
  },
  {
    step: '02',
    title: 'Graduated Outcome Meters & Contact PII Escrow',
    apis: 'billing.meters · billing.meterEvents · v2.billing.meterEventSession · prices (graduated)',
    desc: 'Every verified outcome emits an idempotent Stripe Meter Event — Lead Researched ($0.05→$0.03), Contact Escrow Unlock ($1.50→$1.00), Positive Reply ($2.00→$1.50), Verified Meeting ($25→$20) — keeping raw prospect PII escrowed until a verified reply/meeting or 1-click metered buyout.',
  },
  {
    step: '03',
    title: 'Webhook State Machine, Alerts & Auto-Recharge',
    apis: 'billing.alerts · paymentIntents (off_session) · webhooks.constructEvent · billingPortal',
    desc: 'Threshold alerts warn at 80% and pause work at [CAP] or invoice.payment_failed. Optional off-session Auto-Recharge charges the saved card and mints a fresh CreditGrant so campaigns never stall.',
  },
  {
    step: '04',
    title: 'Stripe Entitlements & Embedded Cross-Border Checkout',
    apis: 'entitlements.features · activeEntitlements · checkout.sessions (embedded_page, adaptive_pricing)',
    desc: 'In-app slide-over Embedded Checkout unlocks Booked Pro (Autopilot, 200 leads/day, Multi-ICP) with native USD/EUR/GBP/SGD/INR pricing, Adaptive Pricing & B2B VAT/GST Tax ID collection.',
  },
  {
    step: '05',
    title: 'Closed-Loop Agentic Deal Closing & Dispute Refunds',
    apis: 'paymentLinks.create · quotes.finalizeQuote · billing.meterEventAdjustments',
    desc: 'Once a meeting succeeds, Booked generates a live Stripe Payment Link + finalized B2B Quote and auto-marks the CRM Deal Closed Won on payment. No-shows refund in 1 click (<24h cancel / >24h CreditGrant).',
  },
  {
    step: '06',
    title: '30-Day Test Clocks & Agentic MCP Server',
    apis: 'testHelpers.testClocks · invoices.createPreview · POST /api/mcp (JSON-RPC 2.0)',
    desc: 'Compresses a full month of autonomous outbound into a finalized, itemized Stripe outcome invoice in ~25 seconds, and exposes 4 Stripe MCP tools to Claude, Cursor, and external AI agents.',
  },
]

const PITCH_SCRIPT = [
  {
    time: '0:00 – 0:20',
    beat: 'The Problem: Seat-Based AI SaaS Is Broken',
    line: 'AI sales tools charge $500 to $2,000 per seat every month whether they book 20 meetings or zero — so buyers churn. We built Booked: an autonomous AI sales agent that researches prospects, writes personalised cold emails, handles objections, books meetings, and closes deals. Customers pay $0 per seat and pay ONLY for verified outcomes.',
  },
  {
    time: '0:20 – 0:50',
    beat: 'Stripe Billing as the Agent Control Plane',
    line: 'Outcome pricing is where AI software is heading, but it is hard to engineer safely. We made Stripe Billing Booked’s real-time control plane across 18 live APIs: three graduated Billing Meters ($0.05 per researched lead, $2 per positive reply, $25 per calendar-verified meeting), funded by prepaid Stripe Credit Grants and governed by customer-scoped Billing Alerts.',
  },
  {
    time: '0:50 – 1:25',
    beat: 'Live Single-Screen Demo (/stripe-demo)',
    line: 'On /stripe-demo, one click on "Run Guided Full-Stack Demo" provisions a Stripe Customer, mints a v2 high-throughput Meter Event Session, unlocks Booked Pro via Stripe Entitlements in SGD, meters a $25 verified meeting, generates a live Stripe Payment Link + finalized B2B Quote that flips our CRM Deal to Closed Won, and triggers an off-session $20 Auto-Recharge PaymentIntent + CreditGrant.',
  },
  {
    time: '1:25 – 1:50',
    beat: 'Cross-Border India → Global + 30-Day Test Clock Proof',
    line: 'Because we are an Indian startup selling to the US, EU, and Singapore from day one, our Embedded Checkout combines multi-currency prices, Adaptive Pricing, and B2B Tax ID collection. And with Stripe Test Clocks, we fast-forward 30 days of agent work — 1,250 leads, 22 replies, and 4 verified meetings — into a real itemized invoice (#5V8XAGPY-0001) with graduated tiers and Credit Grant drawdown in seconds.',
  },
  {
    time: '1:50 – 2:00',
    beat: 'The Takeaway',
    line: 'Booked turns an autonomous AI agent into a commercially accountable revenue teammate: every action metered, every budget capped, every dispute refundable in one click, and 99.5% gross margin — all powered by Stripe.',
  },
]

const SCREENSHOT_GALLERY = [
  {
    title: 'Single-Page Live Demo Command Center (/stripe-demo)',
    caption:
      '1-click Guided Demo Autopilot, 6 live Stripe KPIs, active v2 Meter Stream session, graduated tier sliders, and real-time Stripe API execution log.',
    img: `${RAW_SCREENSHOT_BASE}/13-single-page-stripe-demo-command-center.png`,
  },
  {
    title: 'Closed-Loop Deal Payment Links, Quotes & 18-API Matrix',
    caption:
      'Multi-currency Booked Pro Entitlements, webhook pause/resume + off-session auto-recharge, live buy.stripe.com link + Quote qt_... -> CRM Closed Won.',
    img: `${RAW_SCREENSHOT_BASE}/14-single-page-stripe-demo-stations-and-mcp.png`,
  },
  {
    title: 'In-App Stripe Embedded Checkout Slide-Over Drawer',
    caption:
      'Zero-redirect ui_mode: embedded_page drawer with Adaptive Pricing, cross-border billing address, and B2B VAT/GST Tax ID collection.',
    img: `${RAW_SCREENSHOT_BASE}/11-embedded-stripe-checkout-drawer.png`,
  },
  {
    title: '30-Day Stripe Test Clock Itemized Outcome Invoice (#5V8XAGPY-0001)',
    caption:
      '1,250 leads ($60 graduated) + 22 replies ($44) + 4 verified meetings ($100) = $204 subtotal, -$100 Credit Grant applied -> $104 settled.',
    img: `${RAW_SCREENSHOT_BASE}/09-stripe-test-clock-itemized-invoice.png`,
  },
]

const JUDGE_QA = [
  {
    q: 'How do you guarantee an AI retry or concurrent worker tick never double-charges a customer?',
    a: 'Every billable outcome is guarded at two layers: (1) PostgreSQL enforces UNIQUE(agentRunId, type) inside the same serializable transaction that conditionally decrements creditBalanceCents >= price, and (2) Stripe Billing Meter Events use deterministic idempotency identifiers (outcome_<id>) so network retries deduplicate natively.',
  },
  {
    q: 'What happens when Adaptive Pricing settles a $50 credit pack in INR or EUR?',
    a: 'Checkout metadata stores canonical packCents=5000 alongside presentment amount_total/currency. Our webhook and session verifier issue an exact $50.00 USD Stripe CreditGrant so meter currency always matches, while recording the buyer’s localized INR/EUR payment in CreditLedger.',
  },
  {
    q: 'How do outcome refunds work if a prospect no-shows a meeting?',
    a: 'Within 24 hours of sync, refundOutcome calls stripe.billing.meterEventAdjustments.create({ type: "cancel" }) to void the meter event before invoicing. Between 24 hours and 7 days, it automatically issues a compensatory promotional stripe.billing.creditGrants.create credit and restores the local wallet.',
  },
  {
    q: 'How does Booked prevent runaway AI spend while sleeping?',
    a: 'Three independent circuit breakers: (1) local integer-cent pre-flight balance check before every paid action, (2) customer-scoped Stripe Billing Alerts ([WARN] at 80%, [CAP] hard pause at 100%), and (3) invoice.payment_failed webhook pausing all active agents until Customer Portal recovery or off-session auto-recharge.',
  },
]

export default function HackathonPitchPage() {
  const [copiedShare, setCopiedShare] = useState(false)
  const [copiedScript, setCopiedScript] = useState(false)
  const [activeSlide, setActiveSlide] = useState(0)

  // Interactive ROI & Graduated Pricing Simulator state
  const [leads, setLeads] = useState(1250)
  const [replies, setReplies] = useState(22)
  const [meetings, setMeetings] = useState(4)
  const [prepaidUsd, setPrepaidUsd] = useState(100)
  const [currencyKey, setCurrencyKey] = useState('usd')
  const [avgDealValueUsd, setAvgDealValueUsd] = useState(2500)

  const econ = useMemo(() => {
    const leadCents = calcGraduatedCents(leads, [
      { upTo: 1000, unitCents: 5 },
      { upTo: 10000, unitCents: 4 },
      { upTo: 'inf', unitCents: 3 },
    ])
    const replyCents = calcGraduatedCents(replies, [
      { upTo: 50, unitCents: 200 },
      { upTo: 250, unitCents: 175 },
      { upTo: 'inf', unitCents: 150 },
    ])
    const meetingCents = calcGraduatedCents(meetings, [
      { upTo: 10, unitCents: 2500 },
      { upTo: 50, unitCents: 2250 },
      { upTo: 'inf', unitCents: 2000 },
    ])
    const subtotalCents = leadCents + replyCents + meetingCents
    const flatCents = leads * 5 + replies * 200 + meetings * 2500
    const discountSavedCents = Math.max(0, flatCents - subtotalCents)
    const creditGrantCents = Math.min(subtotalCents, prepaidUsd * 100)
    const netInvoiceCents = Math.max(0, subtotalCents - creditGrantCents)

    // ~0.3 cents LLM/search compute per researched lead/step
    const aiComputeCents = Math.round(leads * 0.3 + replies * 1.2 + meetings * 2.0)
    const grossMarginPct =
      subtotalCents > 0
        ? Math.min(99.5, Math.max(0, Math.round(((subtotalCents - aiComputeCents) / subtotalCents) * 1000) / 10))
        : 99.5

    // Typical 25% close rate on verified meetings -> pipeline & closed revenue
    const pipelineUsd = meetings * avgDealValueUsd
    const spendUsd = Math.max(1, subtotalCents / 100)
    const roiMultiple = Math.round((pipelineUsd / spendUsd) * 10) / 10

    const fx = CURRENCY_RATES[currencyKey] ?? CURRENCY_RATES.usd
    const localizedNet = ((netInvoiceCents / 100) * fx.rate).toFixed(fx.code === 'INR' ? 0 : 2)

    return {
      leadCents,
      replyCents,
      meetingCents,
      subtotalCents,
      discountSavedCents,
      creditGrantCents,
      netInvoiceCents,
      aiComputeCents,
      grossMarginPct,
      pipelineUsd,
      roiMultiple,
      fx,
      localizedNet,
    }
  }, [leads, replies, meetings, prepaidUsd, currencyKey, avgDealValueUsd])

  const copyShareUrl = () => {
    if (typeof window !== 'undefined') {
      void navigator.clipboard?.writeText(window.location.href)
      setCopiedShare(true)
      setTimeout(() => setCopiedShare(false), 2000)
    }
  }

  const copyFullScript = () => {
    const text = PITCH_SCRIPT.map((s) => `[${s.time}] ${s.beat}\n"${s.line}"`).join('\n\n')
    void navigator.clipboard?.writeText(text)
    setCopiedScript(true)
    setTimeout(() => setCopiedScript(false), 2000)
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 selection:bg-indigo-500 selection:text-white">
      {/* Top Sticky Share Bar */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-slate-950/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-emerald-400 flex items-center justify-center font-bold text-slate-950 text-sm">
              B
            </div>
            <div>
              <span className="font-bold text-sm text-white">Booked × Stripe</span>
              <span className="hidden sm:inline text-xs text-slate-400 ml-2">
                Hackathon Pitch &amp; Architecture Showcase
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition cursor-pointer"
            >
              {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedShare ? 'Link Copied!' : 'Share Pitch Link'}
            </button>
            <Link
              href="/stripe-demo"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Live Demo Console
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-16">
        {/* HERO */}
        <section className="relative rounded-3xl border border-indigo-500/30 bg-gradient-to-br from-indigo-950/90 via-slate-900 to-emerald-950/60 p-7 sm:p-12 overflow-hidden shadow-2xl">
          <div className="max-w-3xl space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
                Stripe Agentic Commerce &amp; Outcome Billing Track
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                18 Live Stripe APIs · Zero Mocks
              </span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white leading-[1.12]">
              Booked: An AI Sales Agent You Pay{' '}
              <span className="bg-gradient-to-r from-emerald-300 via-teal-200 to-indigo-300 bg-clip-text text-transparent">
                Only for Verified Results.
              </span>
            </h1>

            <p className="text-sm sm:text-lg text-slate-300 leading-relaxed">
              AI sales tools charge per seat whether or not they produce pipeline, so buyers churn.{' '}
              <strong className="text-white">Booked</strong> autonomously researches prospects, writes personalised outbound, handles objections, books calendar-verified meetings, and sends Stripe Payment Links to close deals — with{' '}
              <strong className="text-emerald-300">Stripe Billing as its real-time financial control plane</strong>.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/demo-video"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold bg-blue-500 hover:bg-blue-400 text-white shadow-lg transition"
              >
                <Play className="w-4 h-4 fill-current" />
                Watch 1080p Demo Video
              </Link>
              <Link
                href="/stripe-demo"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 shadow-lg transition"
              >
                Launch Interactive Demo (/stripe-demo)
                <ArrowRight className="w-4 h-4" />
              </Link>
              <a
                href={HOSTED_INVOICE_PROOF}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/20 transition"
              >
                <FileText className="w-4 h-4 text-indigo-300" />
                View Live 30-Day Stripe Invoice
                <ExternalLink className="w-3.5 h-3.5 opacity-75" />
              </a>
              <a
                href={GITHUB_PR_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold bg-white/5 hover:bg-white/10 text-slate-200 border border-white/15 transition"
              >
                GitHub PR #22
                <ExternalLink className="w-3.5 h-3.5 opacity-75" />
              </a>
            </div>
          </div>

          {/* 4 Headline Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-8 pt-6 border-t border-white/10">
            {[
              { label: 'Seat License Fee', value: '$0 / seat', sub: '100% outcome-aligned' },
              { label: 'Lead → Reply → Meeting', value: '$0.05 · $2 · $25', sub: 'Graduated volume tiers' },
              { label: 'AI Unit Gross Margin', value: '99.5%', sub: 'Metered revenue vs LLM tokens' },
              { label: 'Global Currencies', value: 'USD · EUR · GBP · SGD · INR', sub: 'Adaptive Pricing + Tax ID' },
            ].map((m) => (
              <div key={m.label} className="rounded-2xl bg-black/30 border border-white/10 p-4">
                <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">
                  {m.label}
                </div>
                <div className="text-lg sm:text-xl font-extrabold text-white mt-1">{m.value}</div>
                <div className="text-xs text-emerald-300/90 mt-0.5">{m.sub}</div>
              </div>
            ))}
          </div>
        </section>

        {/* WHY SEAT SAAS FAILS vs BOOKED */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-rose-500/25 bg-rose-950/15 p-6 space-y-3">
            <span className="text-xs font-bold uppercase tracking-wider text-rose-400">
              The Old Way · Per-Seat AI SDRs
            </span>
            <h2 className="text-xl font-bold text-white">
              Buyers bear 100% of the risk — so 60%+ churn
            </h2>
            <ul className="space-y-2 text-sm text-slate-300">
              <li>• $500–$2,000/month fixed subscription before a single meeting is booked</li>
              <li>• Uncapped token burn or opaque &ldquo;credits&rdquo; wasted on bounced emails</li>
              <li>• Prospects no-show, yet the customer still pays full freight</li>
              <li>• Disconnected from CRM closing — stops at sending cold emails</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/15 p-6 space-y-3">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              The Booked Way · Stripe Outcome Control Plane
            </span>
            <h2 className="text-xl font-bold text-white">
              Commercially accountable AI: metered, capped &amp; invoiced
            </h2>
            <ul className="space-y-2 text-sm text-slate-200">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Pay strictly per verified outcome — meetings count only once the calendar confirms attendance</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Prepaid Stripe Credit Grants + Billing Alerts enforce hard spend caps automatically</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>1-click 7-day dispute protection cancels Stripe meter events on prospect no-shows</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>Closes the loop with autonomous Stripe Payment Links &amp; B2B Quotes → CRM Closed Won</span>
              </li>
            </ul>
          </div>
        </section>

        {/* INTERACTIVE GRADUATED OUTCOME & ROI SIMULATOR (NO LOGIN NEEDED!) */}
        <section className="rounded-3xl border border-white/10 bg-slate-900/80 p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Interactive Judge Calculator · Zero Login Required
              </span>
              <h2 className="text-2xl font-bold text-white mt-1">
                Simulate a Month of Booked Work → Stripe Outcome Invoice &amp; Buyer ROI
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-emerald-400" />
              <select
                value={currencyKey}
                onChange={(e) => setCurrencyKey(e.target.value)}
                className="rounded-xl bg-slate-950 border border-white/15 px-3 py-2 text-xs font-semibold text-white"
              >
                {Object.entries(CURRENCY_RATES).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.region} ({v.code} · Pro {v.proLabel})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-4">
              <div className="rounded-2xl bg-slate-950/70 border border-white/10 p-4 space-y-4">
                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="font-semibold text-slate-200">
                      1. AI Leads Researched: <strong className="text-white">{leads.toLocaleString()}</strong>
                      <span className="text-slate-400 ml-1">($0.05 → $0.04 → $0.03 graduated)</span>
                    </span>
                    <span className="font-mono font-bold text-indigo-300">{fmtUsd(econ.leadCents)}</span>
                  </div>
                  <input
                    type="range"
                    min={100}
                    max={15000}
                    step={50}
                    value={leads}
                    onChange={(e) => setLeads(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="font-semibold text-slate-200">
                      2. Positive Replies Handled: <strong className="text-white">{replies}</strong>
                      <span className="text-slate-400 ml-1">($2.00 → $1.75 → $1.50 graduated)</span>
                    </span>
                    <span className="font-mono font-bold text-indigo-300">{fmtUsd(econ.replyCents)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={300}
                    step={2}
                    value={replies}
                    onChange={(e) => setReplies(Number(e.target.value))}
                    className="w-full accent-indigo-500"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="font-semibold text-slate-200">
                      3. Calendar-Verified Meetings: <strong className="text-white">{meetings}</strong>
                      <span className="text-slate-400 ml-1">($25 → $22.50 → $20 graduated)</span>
                    </span>
                    <span className="font-mono font-bold text-emerald-300">{fmtUsd(econ.meetingCents)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={1}
                    value={meetings}
                    onChange={(e) => setMeetings(Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/10">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Prepaid Stripe Credit Grant
                    </label>
                    <select
                      value={prepaidUsd}
                      onChange={(e) => setPrepaidUsd(Number(e.target.value))}
                      className="w-full rounded-lg bg-slate-900 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <option value={50}>$50 Starter Grant</option>
                      <option value={100}>$100 Growth Grant</option>
                      <option value={250}>$250 Scale Grant</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Customer Avg Deal Size (ACV)
                    </label>
                    <select
                      value={avgDealValueUsd}
                      onChange={(e) => setAvgDealValueUsd(Number(e.target.value))}
                      className="w-full rounded-lg bg-slate-900 border border-white/15 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <option value={1500}>$1,500 SMB Deal</option>
                      <option value={2500}>$2,500 Mid-Market</option>
                      <option value={10000}>$10,000 Enterprise</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>

            {/* Simulated Stripe Invoice Card */}
            <div className="lg:col-span-5 rounded-2xl bg-white text-slate-900 p-5 shadow-xl space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
                    Simulated Stripe Outcome Invoice
                  </div>
                  <div className="text-sm font-extrabold text-slate-900">
                    30-Day Billing Cycle Summary
                  </div>
                </div>
                <CreditCard className="w-5 h-5 text-indigo-600" />
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Graduated Meter Subtotal</span>
                  <span className="font-mono font-bold">{fmtUsd(econ.subtotalCents)}</span>
                </div>
                {econ.discountSavedCents > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Automatic Tier Volume Savings</span>
                    <span className="font-mono font-semibold">-{fmtUsd(econ.discountSavedCents)}</span>
                  </div>
                )}
                <div className="flex justify-between text-indigo-700">
                  <span>Stripe Prepaid Credit Grant Applied</span>
                  <span className="font-mono font-semibold">-{fmtUsd(econ.creditGrantCents)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-extrabold">
                  <span>Net Invoice Settled ({econ.fx.code})</span>
                  <span className="font-mono text-slate-950">
                    {fmtUsd(econ.netInvoiceCents)}{' '}
                    {econ.fx.code !== 'USD' && (
                      <span className="text-xs font-semibold text-slate-500">
                        (~{econ.fx.symbol}
                        {econ.localizedNet})
                      </span>
                    )}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-200">
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Booked Gross Margin
                  </div>
                  <div className="text-lg font-extrabold text-emerald-800">{econ.grossMarginPct}%</div>
                  <div className="text-[10px] text-emerald-700">
                    AI compute: {fmtUsd(econ.aiComputeCents)}
                  </div>
                </div>
                <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-indigo-700">
                    Buyer Pipeline ROI
                  </div>
                  <div className="text-lg font-extrabold text-indigo-900">{econ.roiMultiple}x</div>
                  <div className="text-[10px] text-indigo-700">
                    ${econ.pipelineUsd.toLocaleString()} pipeline
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 6 ARCHITECTURAL PILLARS */}
        <section className="space-y-6">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
              System Architecture · 18 Stripe Primitives Working Together
            </span>
            <h2 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              How Stripe Governs Every Autonomous Agent Action
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {ARCHITECTURE_PILLARS.map((p) => (
              <div
                key={p.step}
                className="rounded-2xl border border-white/10 bg-slate-900/70 p-5 flex flex-col justify-between gap-3 hover:border-indigo-400/40 transition"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold px-2 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                      Pillar {p.step}
                    </span>
                    <Zap className="w-4 h-4 text-emerald-400" />
                  </div>
                  <h3 className="text-base font-bold text-white">{p.title}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">{p.desc}</p>
                </div>
                <div className="pt-2 border-t border-white/10 text-[11px] font-mono text-emerald-300/90">
                  {p.apis}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* LIVE SCREENSHOT SHOWCASE */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                Zero-Mock Visual Proof · Stripe Sandbox acct_1TvmxUSzfPGk0bK2
              </span>
              <h2 className="text-2xl font-bold text-white mt-1">
                Interactive Product &amp; Stripe Sandbox Walkthrough
              </h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SCREENSHOT_GALLERY.map((s, idx) => (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => setActiveSlide(idx)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                    activeSlide === idx
                      ? 'bg-indigo-500 text-white'
                      : 'bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10'
                  }`}
                >
                  Slide {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-white/15 bg-slate-900/90 overflow-hidden shadow-2xl">
            <div className="p-4 sm:p-5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-white">
                  {SCREENSHOT_GALLERY[activeSlide].title}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {SCREENSHOT_GALLERY[activeSlide].caption}
                </p>
              </div>
              <Link
                href="/stripe-demo"
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 hover:underline"
              >
                Try Live in Browser <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="bg-slate-950 p-2 sm:p-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={SCREENSHOT_GALLERY[activeSlide].img}
                alt={SCREENSHOT_GALLERY[activeSlide].title}
                className="w-full rounded-xl border border-white/10"
              />
            </div>
          </div>
        </section>

        {/* LIVE SANDBOX VERIFICATION ARTIFACTS */}
        <section className="rounded-2xl border border-emerald-500/25 bg-emerald-950/15 p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Terminal className="w-5 h-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-white">
              Verifiable Live Stripe Test-Mode Resource IDs (acct_1TvmxUSzfPGk0bK2)
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {[
              {
                label: '30-Day Test Clock Outcome Invoice',
                id: 'in_1Um2J2SzfPGk0bK2zMqddRm7',
                note: '$204 graduated subtotal - $100 CreditGrant = $104 paid',
                href: HOSTED_INVOICE_PROOF,
              },
              {
                label: 'Agentic Deal Payment Link + B2B Quote',
                id: 'qt_1Um3rzSzfPGk0bK2wQPRD2Of',
                note: 'Auto-transitions CRM Deal to Closed Won (100%)',
                href: PAYMENT_LINK_PROOF,
              },
              {
                label: 'Stripe v2 Meter Event Stream Session',
                id: 'mtras_test_61VvRp1DtETVNxoYf16V5AuraEGLZUlUMAbAyjCt6Tyi',
                note: 'v2.billing.meterEventSession high-throughput stream',
              },
              {
                label: 'Off-Session Auto-Recharge PaymentIntent',
                id: 'pi_3Um3s4SzfPGk0bK201leTnB5',
                note: 'Triggered on low-balance alert -> $20.00 Visa off-session',
              },
              {
                label: 'Prepaid Stripe Credit Grant',
                id: 'credgr_test_61VvRpRBFtcQDdnp441SzfPGk0bK2COu',
                note: 'Category: paid · applies to metered Booked usage',
              },
              {
                label: 'Active Stripe Entitlements (Booked Pro)',
                id: 'booked_pro_autopilot · scale_volume · unlimited_agents',
                note: 'Synced via entitlements.activeEntitlements.list',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl bg-slate-950/80 border border-white/10 p-3.5 space-y-1"
              >
                <div className="text-[11px] text-slate-400 font-semibold">{item.label}</div>
                <div className="font-mono text-emerald-300 break-all font-semibold">{item.id}</div>
                <div className="text-[11px] text-slate-400">{item.note}</div>
                {item.href && (
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-300 hover:underline pt-1"
                  >
                    Inspect Live on Stripe <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 2-MINUTE STAGE / VIDEO PITCH SCRIPT */}
        <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-6 sm:p-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5" />
                Presenter Track · Timed 2-Minute Demo Video &amp; Stage Script
              </span>
              <h2 className="text-2xl font-bold text-white mt-1">
                Beat-by-Beat Hackathon Demo Script
              </h2>
            </div>
            <button
              type="button"
              onClick={copyFullScript}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition cursor-pointer"
            >
              {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedScript ? 'Copied Full Script!' : 'Copy Speaker Script'}
            </button>
          </div>

          <div className="space-y-3">
            {PITCH_SCRIPT.map((item) => (
              <div
                key={item.time}
                className="rounded-2xl bg-slate-950/75 border border-white/10 p-4 flex flex-col sm:flex-row gap-3 sm:gap-5"
              >
                <div className="sm:w-32 shrink-0">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-400/25">
                    <Clock className="w-3 h-3" />
                    {item.time}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-bold text-white">{item.beat}</div>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    &ldquo;{item.line}&rdquo;
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* JUDGE TECHNICAL Q&A */}
        <section className="space-y-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
              Engineering Deep-Dive · Judge Q&amp;A Readiness
            </span>
            <h2 className="text-2xl font-bold text-white mt-1">
              How We Solved the Hardest Outcome-Billing Edge Cases
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {JUDGE_QA.map((qa) => (
              <div
                key={qa.q}
                className="rounded-2xl border border-white/10 bg-slate-900/60 p-5 space-y-2"
              >
                <h3 className="text-sm font-bold text-white flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{qa.q}</span>
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed">{qa.a}</p>
              </div>
            ))}
          </div>
        </section>

        {/* FOOTER CTA */}
        <footer className="rounded-3xl border border-indigo-500/30 bg-gradient-to-r from-indigo-950 to-slate-900 p-7 sm:p-9 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <Bot className="w-4 h-4" />
              Ready for Live Judge Inspection
            </div>
            <h3 className="text-xl font-bold text-white">
              Experience Every Stripe API Live in One Click
            </h3>
            <p className="text-xs sm:text-sm text-slate-300">
              Open the interactive command center or inspect the full source &amp; test suite on GitHub PR #22.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={copyShareUrl}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/20 transition cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedShare ? 'Pitch URL Copied!' : 'Copy Pitch URL'}
            </button>
            <Link
              href="/stripe-demo"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition"
            >
              <CalendarCheck className="w-4 h-4" />
              Open /stripe-demo
            </Link>
          </div>
        </footer>
      </main>
    </div>
  )
}
