'use client'

import { useCallback, useEffect, useState } from 'react'
import { CreditCard, ExternalLink, Loader2, RefreshCw, AlertCircle, CheckCircle2 } from 'lucide-react'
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

interface BillingState {
  creditBalanceCents: number
  lowBalanceWarnedAt: string | null
  bookedEnabled: boolean
  hasStripeCustomer: boolean
  hasMeteredSubscription: boolean
  stripeConfigured: boolean
  ledger: LedgerEntry[]
  outcomes: OutcomeEntry[]
}

const TOPUP_BUTTONS = [
  { amountCents: 5000, label: '+$50 Credits', tag: 'Starter' },
  { amountCents: 10000, label: '+$100 Credits', tag: 'Growth' },
  { amountCents: 25000, label: '+$250 Credits', tag: 'Scale' },
] as const

function formatUsd(cents: number): string {
  const abs = Math.abs(cents) / 100
  return `${cents < 0 ? '-' : ''}$${abs.toFixed(2)}`
}

export function BillingCreditsSection({ hidden = false }: { hidden?: boolean } = {}) {
  const [data, setData] = useState<BillingState | null>(null)
  const [loading, setLoading] = useState(true)
  const [checkoutPack, setCheckoutPack] = useState<number | null>(null)
  const [portalLoading, setPortalLoading] = useState(false)
  const [refundingId, setRefundingId] = useState<string | null>(null)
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
    const billingParam =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('billing')
        : null

    fetch('/api/billing/balance')
      .then(async (r) => {
        if (!r.ok) {
          const err = await r.json().catch(() => ({}))
          throw new Error(err.error || 'Failed to load billing')
        }
        return r.json() as Promise<BillingState>
      })
      .then((json) => {
        if (!active) return
        setData(json)
        if (billingParam === 'success') {
          setNotice('Payment completed! Prepaid credits appear as soon as the Stripe webhook processes.')
        } else if (billingParam === 'canceled') {
          setNotice('Checkout was canceled — no charge was made.')
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load billing')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  async function handleTopUp(packCents: number) {
    setCheckoutPack(packCents)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packCents }),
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

  async function handleManageBilling() {
    setPortalLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/stripe/portal', { method: 'POST' })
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
        body: JSON.stringify({ outcomeId, reason: 'Disputed from billing ledger' }),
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

  return (
    <section
      id="billing"
      hidden={hidden}
      className={cn('bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-6 space-y-5', hidden && 'hidden')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-9 h-9 bg-blue-50 dark:bg-blue-950 rounded-lg">
            <CreditCard className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">
              Billing &amp; Credits
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Outcome pricing: $0.05/qualified lead · $2.00/positive reply · $25.00/verified meeting
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshBalance()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleManageBilling()}
            disabled={portalLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors"
          >
            {portalLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ExternalLink className="w-3.5 h-3.5" />
            )}
            Manage billing
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 dark:border-emerald-900/50 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 dark:border-red-900/50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {data && !data.stripeConfigured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          Stripe keys are not configured in this environment yet (<code className="font-mono">STRIPE_SECRET_KEY</code>). Local ledger tracking works; checkout and portal require Stripe keys.
        </div>
      )}

      {/* Balance + Top-up Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-800/40 p-4">
        <div>
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide">
            Prepaid Credit Balance
          </p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white mt-0.5">
            {loading ? '—' : formatUsd(data?.creditBalanceCents ?? 0)}
          </p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
            Applied automatically against metered outcome invoices.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {TOPUP_BUTTONS.map((pack) => (
            <button
              key={pack.amountCents}
              type="button"
              onClick={() => void handleTopUp(pack.amountCents)}
              disabled={checkoutPack !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-gray-900 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 disabled:opacity-50 transition-colors"
            >
              {checkoutPack === pack.amountCents && (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              )}
              {pack.label}
            </button>
          ))}
        </div>
      </div>

      {/* Credit Ledger */}
      <div>
        <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">
          Credit Ledger
        </h3>
        {!data || data.ledger.length === 0 ? (
          <p className="text-xs text-gray-400 py-3 border border-dashed border-gray-200 dark:border-gray-800 rounded-xl text-center">
            No credit transactions yet. Top up credits above to fund autonomous agent runs.
          </p>
        ) : (
          <div className="overflow-x-auto border border-gray-200 dark:border-gray-800 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-800">
                <tr>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Kind</th>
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
                      <span className="inline-flex px-2 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300">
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
        )}
      </div>

      {/* Outcomes (with Dispute/Refund button) */}
      {data && data.outcomes.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">
            Metered Outcomes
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
                    <td className="px-3 py-2 text-gray-700 dark:text-gray-200 font-medium">
                      {o.type}
                    </td>
                    <td className="px-3 py-2 text-gray-600 dark:text-gray-300">{o.status}</td>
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
                          className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50"
                        >
                          {refundingId === o.id ? 'Refunding…' : 'Dispute'}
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
