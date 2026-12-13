'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  AlertCircle,
  AlertTriangle,
  CalendarCheck,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Globe2,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/cn'

interface LedgerEntry {
  id: string
  amountCents: number
  kind: string
  description: string | null
  balanceAfterCents: number
  stripeCheckoutSessionId: string | null
  stripeCreditGrantId: string | null
  createdAt: string
}

interface OutcomeEntry {
  id: string
  type: string
  amountCents: number
  status: string
  stripeSyncedAt: string | null
  createdAt: string
}

interface EntitlementSpec {
  lookupKey: string
  name: string
  description: string
}

interface BillingState {
  plan?: string
  activeEntitlements?: string[]
  availableEntitlements?: EntitlementSpec[]
  creditBalanceCents: number
  lowBalanceWarnedAt: string | null
  bookedEnabled: boolean
  hasStripeCustomer: boolean
  hasMeteredSubscription: boolean
  hasProSubscription?: boolean
  stripeConfigured: boolean
  stripeTestMode?: boolean
  ledger: LedgerEntry[]
  outcomes: OutcomeEntry[]
}

const CREDIT_PLANS = [
  {
    amountCents: 5000,
    priceLabel: '$50',
    name: 'Starter',
    badge: 'Great for Demo',
    featured: false,
    perks: [
      'Up to 1,000 AI-researched leads ($0.05/lead)',
      'Or 25 positive replies / 2 verified meetings',
      '1-Click LinkedIn Auto-DM & Inbox Sync',
    ],
  },
  {
    amountCents: 10000,
    priceLabel: '$100',
    name: 'Growth',
    badge: 'Most Popular',
    featured: true,
    perks: [
      'Graduated tier discounts above 1,000 leads ($0.04/lead)',
      'Or 50+ positive replies / 4 verified meetings',
      'Autonomous AI Reply + Calendar-Verified Booking',
    ],
  },
  {
    amountCents: 25000,
    priceLabel: '$250',
    name: 'Scale',
    badge: 'Teams & Agencies',
    featured: false,
    perks: [
      'High-volume tier pricing down to $0.03/lead & $20/meeting',
      'Adaptive local-currency checkout + B2B VAT/GST ID',
      'Multi-inbox warmup + priority agent runs',
    ],
  },
] as const

const PRO_CURRENCIES = [
  { code: 'usd', label: 'USD ($49/mo)' },
  { code: 'eur', label: 'EUR (€45/mo)' },
  { code: 'gbp', label: 'GBP (£39/mo)' },
  { code: 'sgd', label: 'SGD (S$65/mo)' },
  { code: 'inr', label: 'INR (₹3,999/mo)' },
] as const

function formatUsd(cents: number): string {
  const abs = Math.abs(cents) / 100
  return `${cents < 0 ? '-' : ''}$${abs.toFixed(2)}`
}

export function BillingCreditsSection({
  hidden = false,
  returnPath = '/settings',
}: {
  hidden?: boolean
  returnPath?: '/billing' | '/settings'
} = {}) {
  const { update: updateSession } = useSession()
  const [data, setData] = useState<BillingState | null>(null)
  const [loading, setLoading] = useState(true)
  const [checkoutPack, setCheckoutPack] = useState<number | null>(null)
  const [proLoading, setProLoading] = useState(false)
  const [proCurrency, setProCurrency] = useState<string>('usd')
  const [portalLoading, setPortalLoading] = useState(false)
  const [refundingId, setRefundingId] = useState<string | null>(null)
  const [copiedCard, setCopiedCard] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refreshBalance = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/balance')
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setError(err.error || 'Could not load billing balance.')
        return
      }
      const json: BillingState = await res.json()
      setData(json)
      setError(null)
    } catch {
      setError('Network error loading billing details.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true

    async function init() {
      const params =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
      const billingParam = params?.get('billing') ?? null
      const sessionId = params?.get('session_id') ?? null

      // Instant verification on return from Stripe Checkout — works without waiting for webhooks!
      if ((billingParam === 'success' || billingParam === 'pro_activated') && sessionId) {
        try {
          const vRes = await fetch('/api/stripe/verify-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId }),
          })
          const vJson = await vRes.json().catch(() => ({}))
          if (active && vRes.ok && vJson.verified) {
            if (vJson.kind === 'booked_pro_subscription') {
              setNotice(
                'Booked Pro activated! Stripe Entitlements unlocked Autopilot, 200 leads/day, and Multi-ICP Agents.',
              )
            } else {
              setNotice(
                `Payment successful! Added ${formatUsd(vJson.amountCents)} to your wallet and unlocked the ${String(vJson.plan || 'Pro').toUpperCase()} plan.`,
              )
            }
            updateSession().catch(() => {})
          } else if (active) {
            setNotice('Payment completed! Your prepaid credits and entitlements are ready.')
          }
        } catch {
          if (active) setNotice('Payment completed! Refreshing your credit wallet…')
        }

        if (typeof window !== 'undefined') {
          const cleanUrl = `${window.location.pathname}${window.location.hash}`
          window.history.replaceState({}, '', cleanUrl)
        }
      } else if (billingParam === 'success') {
        if (active) setNotice('Payment completed! Your credit balance has been updated.')
      } else if (billingParam === 'pro_activated') {
        if (active) setNotice('Booked Pro activated! Stripe Entitlements are now live.')
      } else if (billingParam === 'canceled') {
        if (active) setNotice('Stripe Checkout was canceled — no charge was made.')
      }

      try {
        const r = await fetch('/api/billing/balance')
        if (!r.ok) {
          const err = await r.json().catch(() => ({}))
          throw new Error(err.error || 'Failed to load billing')
        }
        const json = (await r.json()) as BillingState
        if (active) setData(json)
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load billing')
      } finally {
        if (active) setLoading(false)
      }
    }

    void init()
    return () => {
      active = false
    }
  }, [updateSession])

  async function handleTopUp(packCents: number) {
    setCheckoutPack(packCents)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'booked_credit_topup', packCents, returnPath }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.url) {
        setError(json.error || 'Could not start Stripe checkout.')
        return
      }
      window.location.assign(json.url)
    } catch {
      setError('Network error starting checkout.')
    } finally {
      setCheckoutPack(null)
    }
  }

  async function handleUpgradePro() {
    setProLoading(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'pro_subscription', currency: proCurrency, returnPath }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.url) {
        setError(json.error || 'Could not start Booked Pro checkout.')
        return
      }
      window.location.assign(json.url)
    } catch {
      setError('Network error starting Booked Pro checkout.')
    } finally {
      setProLoading(false)
    }
  }

  async function handleManageBilling(flow?: 'payment_method_update') {
    setPortalLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/stripe/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnPath, ...(flow ? { flow } : {}) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.url) {
        setError(json.error || 'Could not open billing portal.')
        return
      }
      window.location.assign(json.url)
    } catch {
      setError('Network error opening billing portal.')
    } finally {
      setPortalLoading(false)
    }
  }

  async function handleRefundOutcome(outcomeId: string) {
    setRefundingId(outcomeId)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/billing/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcomeId, reason: 'Disputed from billing wallet' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not refund outcome.')
        return
      }
      setNotice(`Refunded ${formatUsd(json.refundCents)} back to your credit balance.`)
      await refreshBalance()
    } catch {
      setError('Network error processing refund.')
    } finally {
      setRefundingId(null)
    }
  }

  function copyTestCard() {
    navigator.clipboard?.writeText('4242424242424242').catch(() => {})
    setCopiedCard(true)
    setTimeout(() => setCopiedCard(false), 2000)
  }

  const activePlan = (data?.plan || 'free').toLowerCase()
  const activeEntitlements = data?.activeEntitlements ?? []
  const isProEntitled =
    Boolean(data?.hasProSubscription) ||
    activeEntitlements.length > 0 ||
    ['pro', 'growth', 'scale'].includes(activePlan)

  return (
    <section
      id="billing"
      hidden={hidden}
      className={cn(
        'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-6 space-y-6',
        hidden && 'hidden',
      )}
    >
      {/* Top Wallet Summary Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-gray-100 dark:border-gray-800">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="flex items-center justify-center w-11 h-11 bg-blue-50 dark:bg-blue-950 rounded-xl flex-shrink-0">
            <CreditCard className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Available Wallet Balance
              </span>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800">
                {activePlan} plan
              </span>
              {data?.stripeConfigured && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                  {data.stripeTestMode ? 'Stripe Test Mode Active' : 'Stripe Connected'}
                </span>
              )}
            </div>
            <p className="text-3xl font-extrabold text-gray-900 dark:text-white mt-1 tracking-tight">
              {loading ? '—' : formatUsd(data?.creditBalanceCents ?? 0)}
            </p>
            <p className="inline-flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
              <Globe2 className="w-3 h-3" />
              Adaptive local-currency checkout · B2B Tax ID / VAT / GST supported
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshBalance()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {data?.hasStripeCustomer && (
            <button
              type="button"
              onClick={() => void handleManageBilling()}
              disabled={portalLoading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 text-xs font-semibold hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 transition-colors"
            >
              {portalLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5" />
              )}
              Stripe Invoices &amp; Cards
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/30 px-4 py-3 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/30 px-4 py-3 text-xs sm:text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {data?.lowBalanceWarnedAt && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>
              Stripe Billing Alert triggered ({new Date(data.lowBalanceWarnedAt).toLocaleDateString()}):
              top up prepaid credits or update your card in Customer Portal to keep agents running.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleManageBilling('payment_method_update')}
            className="font-semibold underline hover:no-underline"
          >
            Update card in Portal →
          </button>
        </div>
      )}

      {/* 1-Key Setup Helper when Stripe isn't configured yet */}
      {data && !data.stripeConfigured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/90 dark:border-amber-800/60 dark:bg-amber-950/30 p-4 space-y-2">
          <p className="text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-200">
            1-Step Stripe Setup Required (`STRIPE_SECRET_KEY`)
          </p>
          <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
            Copy your <strong>Secret key</strong> (<code className="font-mono">sk_test_...</code>) from{' '}
            <a
              href="https://dashboard.stripe.com/test/apikeys"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold"
            >
              Stripe Test API Keys ↗
            </a>{' '}
            and add <code className="font-mono">STRIPE_SECRET_KEY=sk_test_...</code> in Vercel Environment Variables (or{' '}
            <code className="font-mono">webapp/.env</code> locally). No webhook setup is needed for live demo!
          </p>
        </div>
      )}

      {/* Stripe Test Mode Card Helper */}
      {data?.stripeTestMode && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/60 dark:bg-blue-950/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-blue-900 dark:text-blue-200">
            <strong>Demo Test Card:</strong> Use <code className="font-mono font-bold">4242 4242 4242 4242</code> with any future expiry (e.g. <code className="font-mono">12/30</code>) &amp; any CVC (<code className="font-mono">123</code>).
          </span>
          <button
            type="button"
            onClick={copyTestCard}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-gray-900 border border-blue-200 dark:border-blue-700 font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50"
          >
            {copiedCard ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            {copiedCard ? 'Copied 4242…' : 'Copy Test Card'}
          </button>
        </div>
      )}

      {/* Simple 3-Card Credit / Plan Picker */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-blue-600" />
            Choose a Prepaid Credit Pack (Instant Stripe Checkout)
          </h3>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            Applied automatically against monthly metered outcome invoices
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {CREDIT_PLANS.map((plan) => {
            const isBuying = checkoutPack === plan.amountCents
            return (
              <div
                key={plan.amountCents}
                className={cn(
                  'rounded-2xl border p-5 flex flex-col justify-between transition-all',
                  plan.featured
                    ? 'border-blue-600 ring-1 ring-blue-600 bg-blue-50/30 dark:bg-blue-950/20 shadow-sm'
                    : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900/60',
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-gray-900 dark:text-white">{plan.name}</span>
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-semibold',
                        plan.featured
                          ? 'bg-blue-600 text-white'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300',
                      )}
                    >
                      {plan.badge}
                    </span>
                  </div>

                  <div className="mt-3 flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold text-gray-900 dark:text-white">
                      {plan.priceLabel}
                    </span>
                    <span className="text-xs text-gray-500 dark:text-gray-400">prepaid credits</span>
                  </div>

                  <ul className="mt-4 space-y-2">
                    {plan.perks.map((perk) => (
                      <li key={perk} className="flex items-start gap-2 text-xs text-gray-600 dark:text-gray-300">
                        <Check className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" />
                        <span>{perk}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => void handleTopUp(plan.amountCents)}
                  disabled={checkoutPack !== null}
                  className={cn(
                    'mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50',
                    plan.featured
                      ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm'
                      : 'bg-gray-900 hover:bg-gray-800 dark:bg-white dark:hover:bg-gray-100 text-white dark:text-gray-900',
                  )}
                >
                  {isBuying ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Opening Stripe…
                    </>
                  ) : (
                    <>
                      <CreditCard className="w-4 h-4" />
                      Buy {plan.priceLabel} with Stripe
                    </>
                  )}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      {/* Booked Pro Subscription & Stripe Entitlements */}
      <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 flex-shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                Booked Pro — Powered by Stripe Entitlements
              </h3>
              <p className="text-xs text-gray-600 dark:text-gray-400">
                Unlocks autonomous Autopilot sends, 200 researched leads/day, and multi-ICP agents.
              </p>
            </div>
          </div>

          {!data?.hasProSubscription ? (
            <div className="flex items-center gap-2">
              <select
                aria-label="Pro billing currency"
                value={proCurrency}
                onChange={(e) => setProCurrency(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs text-gray-700 dark:text-gray-200"
              >
                {PRO_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleUpgradePro()}
                disabled={proLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
              >
                {proLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Subscribe Pro
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleManageBilling()}
              className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
            >
              Manage Pro in Portal →
            </button>
          )}
        </div>

        {data?.availableEntitlements && data.availableEntitlements.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {data.availableEntitlements.map((ent) => {
              const unlocked = isProEntitled || activeEntitlements.includes(ent.lookupKey)
              return (
                <div
                  key={ent.lookupKey}
                  className="rounded-lg border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/70 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-1 font-medium text-gray-800 dark:text-gray-200">
                    <span>{ent.name}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                        unlocked
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
                      }`}
                    >
                      {unlocked ? 'Active' : 'Pro'}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                    {ent.description}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Graduated Outcome Pricing Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-800 p-3.5 text-xs">
        <div className="flex items-center gap-2 text-gray-700 dark:text-gray-200">
          <Users className="w-4 h-4 text-blue-600 flex-shrink-0" />
          <span>
            <strong>$0.05→$0.03</strong> / Lead (tiered)
          </span>
        </div>
        <div className="flex items-center gap-2 text-gray-700 dark:text-gray-200">
          <MessageSquare className="w-4 h-4 text-blue-600 flex-shrink-0" />
          <span>
            <strong>$2.00→$1.50</strong> / Positive Reply
          </span>
        </div>
        <div className="flex items-center gap-2 text-gray-700 dark:text-gray-200">
          <CalendarCheck className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>
            <strong>$25→$20</strong> / Verified Meeting
          </span>
        </div>
        <div className="flex items-center gap-2 text-gray-700 dark:text-gray-200">
          <ShieldCheck className="w-4 h-4 text-emerald-600 flex-shrink-0" />
          <span>1-Click 7-Day Refund</span>
        </div>
      </div>

      {/* Recent Wallet Activity */}
      {data && data.ledger.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">
            Recent Wallet Activity
          </h3>
          <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-800">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                  <th className="px-3 py-2 font-medium text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.ledger.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                      {new Date(row.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium capitalize bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300">
                        {row.kind}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-700 dark:text-gray-200">
                      {row.description ?? '—'}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${
                        row.amountCents >= 0 ? 'text-emerald-600' : 'text-red-600'
                      }`}
                    >
                      {row.amountCents >= 0 ? `+${formatUsd(row.amountCents)}` : formatUsd(row.amountCents)}
                    </td>
                    <td className="px-3 py-2 text-right text-gray-700 dark:text-gray-300 whitespace-nowrap">
                      {formatUsd(row.balanceAfterCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Metered Outcomes (with Dispute/Refund button) */}
      {data && data.outcomes.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">
            Outcome Charges (1-Click Dispute Protected)
          </h3>
          <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-800">
                <tr>
                  <th className="px-3 py-2 font-medium">Outcome</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Stripe Sync</th>
                  <th className="px-3 py-2 font-medium text-right">Amount</th>
                  <th className="px-3 py-2 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.outcomes.map((o) => (
                  <tr key={o.id}>
                    <td className="px-3 py-2 text-gray-700 dark:text-gray-200 font-medium capitalize">
                      {o.type.replace(/_/g, ' ')}
                    </td>
                    <td className="px-3 py-2 text-gray-600 dark:text-gray-300 capitalize">{o.status}</td>
                    <td className="px-3 py-2 text-gray-500">
                      {o.stripeSyncedAt ? 'Synced' : 'Pending outbox'}
                    </td>
                    <td className="px-3 py-2 text-right font-medium text-gray-700 dark:text-gray-200">
                      {formatUsd(o.amountCents)}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {o.status === 'charged' ? (
                        <button
                          type="button"
                          onClick={() => void handleRefundOutcome(o.id)}
                          disabled={refundingId === o.id}
                          className="text-xs font-semibold text-red-600 hover:underline disabled:opacity-50"
                        >
                          {refundingId === o.id ? 'Refunding…' : 'Refund'}
                        </button>
                      ) : (
                        <span className="text-gray-400">Refunded</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  )
}
