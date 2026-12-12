'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Rocket,
  Save,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import type {
  BookedAgentConfig,
  EmailAccountOption,
  HealthReport,
  MeetingPageOption,
  PreviewLead,
} from './types'

interface Props {
  initialAgent: BookedAgentConfig | null
  emailAccounts: EmailAccountOption[]
  meetingPages: MeetingPageOption[]
  balanceCents: number
  onSaved: () => Promise<void>
  onCancel?: () => void
}

const TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'UTC',
]

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border ${
        ok
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50'
          : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/50'
      }`}
    >
      {ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
      {label}
    </span>
  )
}

export function BookedWizard({
  initialAgent,
  emailAccounts,
  meetingPages,
  balanceCents,
  onSaved,
  onCancel,
}: Props) {
  const [name, setName] = useState(initialAgent?.name || 'Sales Agent')
  const [targetRole, setTargetRole] = useState(initialAgent?.targetRole || 'CTO')
  const [targetRegion, setTargetRegion] = useState(initialAgent?.targetRegion || 'India')
  const [targetKeywords, setTargetKeywords] = useState(
    initialAgent?.targetKeywords?.join(', ') || 'SaaS, fintech',
  )
  const [minScore, setMinScore] = useState<number>(initialAgent?.minScore ?? 55)
  const [offerBrief, setOfferBrief] = useState(initialAgent?.offerBrief || '')
  const [companyAddress, setCompanyAddress] = useState(initialAgent?.companyAddress || '')
  const [timezone, setTimezone] = useState(initialAgent?.timezone || 'Asia/Kolkata')
  const [emailAccountId, setEmailAccountId] = useState(
    initialAgent?.emailAccountId || emailAccounts[0]?.id || '',
  )
  const [meetingPageId, setMeetingPageId] = useState(
    initialAgent?.meetingPageId || meetingPages[0]?.id || '',
  )
  const [mode, setMode] = useState<'approve' | 'autopilot'>(initialAgent?.mode || 'approve')
  const [dailyNewLeads, setDailyNewLeads] = useState<number>(initialAgent?.dailyNewLeads ?? 20)
  const [monthlyBudgetDollars, setMonthlyBudgetDollars] = useState<string>(
    initialAgent?.monthlyBudgetCents ? String(initialAgent.monthlyBudgetCents / 100) : '',
  )
  const [autoWinDeal, setAutoWinDeal] = useState<boolean>(initialAgent?.autoWinDeal ?? false)

  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewLeads, setPreviewLeads] = useState<PreviewLead[] | null>(null)
  const [previewMessage, setPreviewMessage] = useState<string | null>(null)

  const [healthLoading, setHealthLoading] = useState(false)
  const [healthReport, setHealthReport] = useState<HealthReport | null>(null)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handlePreviewIcp() {
    setPreviewLoading(true)
    setError(null)
    setPreviewMessage(null)
    try {
      const res = await fetch('/api/booked/preview-icp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetRole, targetRegion, targetKeywords, minScore }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Preview failed')
        return
      }
      setPreviewLeads(data.leads ?? [])
      setPreviewMessage(
        data.message ||
          `${data.matchedCount ?? 0} of ${data.totalCount ?? 0} sampled profiles score >= ${minScore}`,
      )
    } catch {
      setError('Network error while previewing ICP leads')
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleHealthCheck() {
    if (!emailAccountId) {
      setError('Select an email account first')
      return
    }
    setHealthLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/booked/health-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailAccountId, testConnections: true }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Health check failed')
        return
      }
      setHealthReport(data.health)
    } catch {
      setError('Network error running DNS & connection check')
    } finally {
      setHealthLoading(false)
    }
  }

  async function handleSave(launch: boolean) {
    setSaving(true)
    setError(null)
    try {
      const budgetCents =
        monthlyBudgetDollars.trim() && Number(monthlyBudgetDollars) > 0
          ? Math.round(Number(monthlyBudgetDollars) * 100)
          : null

      const res = await fetch('/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          targetRole,
          targetRegion,
          targetKeywords,
          minScore,
          offerBrief,
          companyAddress,
          timezone,
          emailAccountId: emailAccountId || null,
          meetingPageId: meetingPageId || null,
          mode,
          dailyNewLeads,
          monthlyBudgetCents: budgetCents,
          autoWinDeal,
          launch,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Failed to save Booked Agent configuration')
        return
      }
      await onSaved()
    } catch {
      setError('Network error saving configuration')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            Configure Booked AI Sales Agent
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Pay only for verified outcomes: $0.05/lead · $2/positive reply · $25/verified meeting
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="text-sm font-medium text-gray-600 dark:text-gray-300 hover:text-gray-900 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700"
          >
            Back to Dashboard
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Step 1: ICP */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          1. Target Ideal Customer Profile (ICP)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Agent Name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              placeholder="Sales Agent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Target Role
            </label>
            <input
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              placeholder="CTO, VP Engineering"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Target Region
            </label>
            <input
              value={targetRegion}
              onChange={(e) => setTargetRegion(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              placeholder="India, US"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Keywords (comma separated)
            </label>
            <input
              value={targetKeywords}
              onChange={(e) => setTargetKeywords(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
              placeholder="SaaS, AI, fintech"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-3">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
              Minimum ICP Fit Score: <strong className="text-gray-900 dark:text-gray-100">{minScore}</strong>/100
            </label>
            <input
              type="range"
              min={30}
              max={90}
              step={5}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="w-32 accent-blue-600"
            />
          </div>
          <button
            type="button"
            onClick={handlePreviewIcp}
            disabled={previewLoading}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 disabled:opacity-50"
          >
            {previewLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Preview Sample Leads (Free)
          </button>
        </div>

        {previewMessage && (
          <div className="rounded-lg bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-700 p-3 space-y-2">
            <p className="text-xs font-medium text-gray-700 dark:text-gray-300">{previewMessage}</p>
            {previewLeads && previewLeads.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {previewLeads.map((l, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 bg-white dark:bg-gray-900 rounded-md px-3 py-2 border border-gray-100 dark:border-gray-800 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 dark:text-gray-100 truncate">
                        {l.fullName} {l.company ? `· ${l.company}` : ''}
                      </p>
                      <p className="text-gray-500 dark:text-gray-400 truncate">{l.headline || l.location}</p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold flex-shrink-0 ${
                        l.qualified
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400'
                      }`}
                    >
                      {l.score}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Offer Brief */}
      <section className="space-y-3 border-t border-gray-100 dark:border-gray-800 pt-4">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          2. Offer Brief & Compliance Identity
        </h3>
        <div>
          <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
            Offer Brief (AI only cites facts, metrics & proof points written here)
          </label>
          <textarea
            rows={3}
            value={offerBrief}
            onChange={(e) => setOfferBrief(e.target.value)}
            placeholder="We help fintech engineering teams catch payment webhook failures before settlement windows. Sandbox setup takes 15 minutes with zero production downtime."
            className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Physical Company Mailing Address (CAN-SPAM footer)
            </label>
            <input
              value={companyAddress}
              onChange={(e) => setCompanyAddress(e.target.value)}
              placeholder="OutreachAI Inc., 91 Springboard, Bengaluru 560001"
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Send Window Timezone (Mon–Fri, 9am–6pm)
            </label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Step 3: Sending Account + Calendar */}
      <section className="space-y-3 border-t border-gray-100 dark:border-gray-800 pt-4">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          3. Sending Mailbox, DNS Check & Booking Calendar
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                Email Account (SMTP/SES/SendGrid + IMAP)
              </label>
              <Link href="/settings" className="text-xs text-blue-600 hover:underline">
                Manage mailboxes
              </Link>
            </div>
            <select
              value={emailAccountId}
              onChange={(e) => setEmailAccountId(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <option value="">Select email account...</option>
              {emailAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.email}) · {acc.provider.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                Booking Meeting Page
              </label>
              <Link href="/bookings" className="text-xs text-blue-600 hover:underline">
                Manage meeting pages
              </Link>
            </div>
            <select
              value={meetingPageId}
              onChange={(e) => setMeetingPageId(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            >
              <option value="">Select booking calendar...</option>
              {meetingPages.map((mp) => (
                <option key={mp.id} value={mp.id}>
                  {mp.title} (/meet/{mp.slug} · {mp.duration}m)
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleHealthCheck}
            disabled={healthLoading || !emailAccountId}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 disabled:opacity-50"
          >
            {healthLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            Run DNS (SPF/DKIM/DMARC) & Connection Check
          </button>
          {healthReport && (
            <div className="flex flex-wrap items-center gap-2">
              <StatusPill ok={healthReport.spf} label="SPF" />
              <StatusPill
                ok={healthReport.dkim}
                label={healthReport.dkimSelector ? `DKIM (${healthReport.dkimSelector})` : 'DKIM'}
              />
              <StatusPill ok={healthReport.dmarc} label="DMARC" />
              <StatusPill ok={healthReport.smtpOk} label="SMTP" />
              <StatusPill ok={healthReport.imapOk} label="IMAP" />
              <StatusPill ok={healthReport.warmupReady} label={`Age ${healthReport.warmupDays}d`} />
            </div>
          )}
        </div>
        {healthReport && healthReport.warnings.length > 0 && (
          <ul className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3 list-disc list-inside space-y-0.5">
            {healthReport.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        )}
      </section>

      {/* Step 4: Guardrails & Mode */}
      <section className="space-y-3 border-t border-gray-100 dark:border-gray-800 pt-4">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
          4. Approval Mode & Spend Guardrails
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setMode('approve')}
            className={`text-left rounded-lg border p-3 transition-colors ${
              mode === 'approve'
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-gray-200 dark:border-gray-700'
            }`}
          >
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              Approve Queue First (Recommended)
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              First-touch cold emails land in Outreach Queue for one-click review before sending.
            </p>
          </button>
          <button
            type="button"
            onClick={() => setMode('autopilot')}
            className={`text-left rounded-lg border p-3 transition-colors ${
              mode === 'autopilot'
                ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/30'
                : 'border-gray-200 dark:border-gray-700'
            }`}
          >
            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">Full Autopilot</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Validated drafts send automatically within business hours (escalates if checks fail).
            </p>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Daily New Leads Cap (max 50)
            </label>
            <input
              type="number"
              min={1}
              max={50}
              value={dailyNewLeads}
              onChange={(e) => setDailyNewLeads(Number(e.target.value) || 20)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
              Monthly Spend Cap (USD, optional)
            </label>
            <input
              type="number"
              min={5}
              placeholder="e.g. 200"
              value={monthlyBudgetDollars}
              onChange={(e) => setMonthlyBudgetDollars(e.target.value)}
              className="w-full rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-gray-100"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoWinDeal}
              onChange={(e) => setAutoWinDeal(e.target.checked)}
              className="rounded border-gray-300 accent-blue-600"
            />
            Auto-mark CRM deal Closed Won on verified meeting
          </label>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 dark:border-gray-800 pt-4">
        <div className="text-xs text-gray-500 dark:text-gray-400">
          Available Balance:{' '}
          <strong className="text-gray-900 dark:text-gray-100">
            ${(balanceCents / 100).toFixed(2)}
          </strong>{' '}
          {balanceCents < 50 && (
            <Link href="/settings#billing" className="text-blue-600 hover:underline ml-1">
              Top up credits
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            Save Config
          </button>
          <button
            type="button"
            onClick={() => handleSave(true)}
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
            Save & Launch Agent
          </button>
        </div>
      </div>
    </div>
  )
}
