'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  ExternalLink,
  Mail,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react'
import { cn } from '@/lib/cn'

// ── Types ────────────────────────────────────────────────────────────────────

interface EmailAccountOption {
  id: string
  name: string
  email: string
  provider: string
  imapHost: string | null
  dailyLimit: number
  dailySendCount: number
  warmupActive: boolean
  isDefault: boolean
}

interface MeetingPageSummary {
  id: string
  slug: string
  title: string
  duration: number
  active: boolean
}

interface BookedAgentData {
  id: string
  name: string
  status: string
  pausedReason: string | null
  mode: string
  targetRole: string
  targetRegion: string
  targetKeywords: string[]
  minScore: number
  dailyNewLeads: number
  monthlyBudgetCents: number | null
  emailAccountId: string | null
  meetingPageId: string | null
  offerBrief: string | null
  timezone: string
  companyAddress: string | null
  autoWinDeal: boolean
  lastTickAt: string | null
}

interface FunnelStage {
  count: number
  spendCents: number
}

interface DashboardPayload {
  agent: BookedAgentData | null
  emailAccounts: EmailAccountOption[]
  meetingPage: MeetingPageSummary | null
  billing: {
    creditBalanceCents: number
    lowBalanceWarnedAt: string | null
    bookedEnabled: boolean
    allowlistRequired: boolean
    stripeConfigured: boolean
    pricesCents: {
      lead_researched: number
      positive_reply: number
      meeting_verified: number
    }
  }
  funnel: {
    researched: FunnelStage
    sent: FunnelStage
    replied: FunnelStage
    positive: FunnelStage
    booked: FunnelStage
    held: FunnelStage
    awaitingApproval: number
    needsReview: number
  }
  heartbeat: {
    lastTickAt: string | null
    minutesAgo: number | null
    stale: boolean
    killed: boolean
  }
}

interface SampleLeadPreview {
  name: string
  headline: string | null
  company: string | null
  location: string | null
  url: string
  score: number
  tier: string
  passesMinScore: boolean
  breakdown: Record<string, number>
}

interface HealthCheckReport {
  accountId: string
  email: string
  domain: string
  provider: string
  dns: {
    spf: boolean
    dkim: 'pass' | 'unknown' | 'fail'
    dkimSelector: string | null
    dmarc: boolean
  }
  smtp: { ok: boolean; message: string }
  imap: { configured: boolean; ok: boolean; message: string }
  warmup: { active: boolean; dailyLimit: number; recommendation: string | null }
  readyForAutopilot: boolean
  blockers: string[]
  warnings: string[]
}

interface RunOutcomeItem {
  id: string
  type: string
  amountCents: number
  status: string
  stripeSyncedAt: string | null
  createdAt: string
}

interface AgentRunRow {
  id: string
  status: string
  currentStep: string
  nextActionAt: string | null
  attempts: number
  followUpsSent: number
  rebuttalsSent: number
  replyClass: string | null
  replyConfidence: number | null
  replyReason: string | null
  replyBody: string | null
  bookingId: string | null
  meetingVerified: boolean
  noShowReportedAt: string | null
  error: string | null
  createdAt: string
  updatedAt: string
  lead: {
    id: string
    firstName: string | null
    lastName: string | null
    email: string | null
    company: string | null
    headline: string | null
    linkedinUrl: string | null
    score: number
  }
  outcomes: RunOutcomeItem[]
  _count?: { events: number }
}

interface AgentEventItem {
  id: string
  type: string
  payload: Record<string, unknown> | null
  createdAt: string
}

interface SentEmailItem {
  id: string
  to: string
  subject: string
  body: string
  status: string
  messageId: string | null
  sentAt: string
  repliedAt: string | null
}

interface RunDetailPayload {
  run: AgentRunRow & { events: AgentEventItem[] }
  emails: SentEmailItem[]
  booking: {
    id: string
    guestName: string
    guestEmail: string
    startAt: string
    endAt: string
    status: string
    noShowAt: string | null
  } | null
  pendingDrafts: Array<{ id: string; subject: string | null; body: string; status: string }>
}

// ── Helpers ──────────────────────────────────────────────────────────────────

const STEP_FILTERS = [
  { key: 'all', label: 'All Runs' },
  { key: 'needs_review', label: 'Needs Review' },
  { key: 'awaiting_approval', label: 'Awaiting Approval' },
  { key: 'waiting_reply', label: 'Waiting Reply' },
  { key: 'handling_objection', label: 'Objection / Q&A' },
  { key: 'booking', label: 'Booking' },
  { key: 'meeting_proposed', label: 'Meeting Proposed' },
  { key: 'meeting_verified', label: 'Verified Held' },
  { key: 'failed', label: 'Failed' },
  { key: 'closed', label: 'Closed' },
] as const

const TIMEZONE_OPTIONS = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Australia/Sydney',
  'UTC',
]

function formatDollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`
}

function formatStepLabel(step: string): string {
  return step.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'running':
    case 'active':
    case 'completed':
    case 'charged':
    case 'confirmed':
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800/50'
    case 'paused':
    case 'pending':
      return 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-900/30 dark:text-amber-400 dark:border-amber-800/50'
    case 'out_of_credits':
    case 'failed':
    case 'canceled':
      return 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-900/30 dark:text-rose-400 dark:border-rose-800/50'
    case 'refunded':
      return 'bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-900/30 dark:text-purple-400 dark:border-purple-800/50'
    default:
      return 'bg-gray-50 text-gray-700 border border-gray-200 dark:bg-gray-900/30 dark:text-gray-400 dark:border-gray-800/50'
  }
}

function isWithinSevenDays(isoDate: string): boolean {
  return Date.now() - new Date(isoDate).getTime() <= 7 * 24 * 60 * 60 * 1000
}

// ── Page Component ───────────────────────────────────────────────────────────

export default function BookedPage() {
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bannerMsg, setBannerMsg] = useState<{ kind: 'success' | 'info'; text: string } | null>(null)

  // Setup Wizard toggle + form state
  const [editingWizard, setEditingWizard] = useState(false)
  const [agentName, setAgentName] = useState('Sales Agent')
  const [targetRole, setTargetRole] = useState('')
  const [targetRegion, setTargetRegion] = useState('')
  const [targetKeywordsInput, setTargetKeywordsInput] = useState('')
  const [minScore, setMinScore] = useState(55)
  const [offerBrief, setOfferBrief] = useState('')
  const [emailAccountId, setEmailAccountId] = useState('')
  const [meetingPageId, setMeetingPageId] = useState('')
  const [mode, setMode] = useState<'approve' | 'autopilot'>('approve')
  const [dailyNewLeads, setDailyNewLeads] = useState(20)
  const [monthlyBudgetDollars, setMonthlyBudgetDollars] = useState('')
  const [timezone, setTimezone] = useState('Asia/Kolkata')
  const [companyAddress, setCompanyAddress] = useState('')
  const [autoWinDeal, setAutoWinDeal] = useState(false)
  const [savingWizard, setSavingWizard] = useState(false)
  const [wizardError, setWizardError] = useState<string | null>(null)

  // ICP Sample Lead Preview state
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewSamples, setPreviewSamples] = useState<SampleLeadPreview[] | null>(null)

  // Health Check state
  const [healthLoading, setHealthLoading] = useState(false)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [healthReport, setHealthReport] = useState<HealthCheckReport | null>(null)

  // Dashboard actions state
  const [togglingStatus, setTogglingStatus] = useState(false)
  const [ticking, setTicking] = useState(false)
  const [topupLoadingCents, setTopupLoadingCents] = useState<number | null>(null)

  // Runs table & detail drawer state
  const [stepFilter, setStepFilter] = useState<string>('all')
  const [runs, setRuns] = useState<AgentRunRow[]>([])
  const [runsTotal, setRunsTotal] = useState(0)
  const [runsLoading, setRunsLoading] = useState(false)

  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [runDetail, setRunDetail] = useState<RunDetailPayload | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailActionBusy, setDetailActionBusy] = useState<string | null>(null)
  const [detailActionMsg, setDetailActionMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const populateFormFromPayload = useCallback((payload: DashboardPayload) => {
    const a = payload.agent
    const defaultEmail = payload.emailAccounts.find((e) => e.isDefault) ?? payload.emailAccounts[0]
    if (a) {
      setAgentName(a.name || 'Sales Agent')
      setTargetRole(a.targetRole || '')
      setTargetRegion(a.targetRegion || '')
      setTargetKeywordsInput((a.targetKeywords ?? []).join(', '))
      setMinScore(a.minScore ?? 55)
      setOfferBrief(a.offerBrief || '')
      setEmailAccountId(a.emailAccountId ?? defaultEmail?.id ?? '')
      setMeetingPageId(a.meetingPageId ?? payload.meetingPage?.id ?? '')
      setMode(a.mode === 'autopilot' ? 'autopilot' : 'approve')
      setDailyNewLeads(a.dailyNewLeads ?? 20)
      setMonthlyBudgetDollars(
        a.monthlyBudgetCents ? String(Math.round(a.monthlyBudgetCents / 100)) : '',
      )
      setTimezone(a.timezone || 'Asia/Kolkata')
      setCompanyAddress(a.companyAddress || '')
      setAutoWinDeal(Boolean(a.autoWinDeal))
    } else {
      setEmailAccountId(defaultEmail?.id ?? '')
      setMeetingPageId(payload.meetingPage?.id ?? '')
    }
  }, [])

  const loadDashboard = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/booked/agent')
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Failed to load Booked Agent')
      }
      const payload: DashboardPayload = await res.json()
      setDashboard(payload)
      populateFormFromPayload(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Booked Agent')
    } finally {
      setLoading(false)
    }
  }, [populateFormFromPayload])

  const loadRuns = useCallback(async (filter: string) => {
    setRunsLoading(true)
    try {
      const res = await fetch(`/api/booked/runs?step=${encodeURIComponent(filter)}&limit=50`)
      if (res.ok) {
        const data = await res.json()
        setRuns(data.runs ?? [])
        setRunsTotal(data.total ?? 0)
      }
    } catch {
      // keep existing rows on transient error
    } finally {
      setRunsLoading(false)
    }
  }, [])

  const loadRunDetail = useCallback(async (runId: string) => {
    setDetailLoading(true)
    setDetailActionMsg(null)
    try {
      const res = await fetch(`/api/booked/runs/${encodeURIComponent(runId)}`)
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Could not load run details')
      }
      const data: RunDetailPayload = await res.json()
      setRunDetail(data)
    } catch (err) {
      setDetailActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to load run detail',
      })
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('billing') === 'success') {
        setBannerMsg({
          kind: 'success',
          text: 'Stripe checkout completed! Your prepaid credits will appear as soon as webhook confirmation lands.',
        })
      } else if (sp.get('billing') === 'canceled') {
        setBannerMsg({
          kind: 'info',
          text: 'Credit top-up checkout was canceled.',
        })
      }
    }
    loadDashboard()
  }, [loadDashboard])

  useEffect(() => {
    if (dashboard?.agent) {
      loadRuns(stepFilter)
    }
  }, [dashboard?.agent, stepFilter, loadRuns])

  useEffect(() => {
    if (selectedRunId) {
      loadRunDetail(selectedRunId)
    }
  }, [selectedRunId, loadRunDetail])

  // ── Wizard Handlers ────────────────────────────────────────────────────────

  async function handlePreviewSamples() {
    if (!targetRole.trim()) {
      setPreviewError('Enter a Target Role first (e.g. "VP of Engineering" or "Head of Sales").')
      return
    }
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const res = await fetch('/api/booked/preview-icp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole: targetRole.trim(),
          targetRegion: targetRegion.trim(),
          targetKeywords: targetKeywordsInput,
          minScore,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Could not preview sample leads')
      }
      setPreviewSamples(data.samples ?? [])
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Preview failed')
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleRunHealthCheck() {
    if (!emailAccountId) {
      setHealthError('Select a sending email account first.')
      return
    }
    setHealthLoading(true)
    setHealthError(null)
    try {
      const res = await fetch('/api/booked/health-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailAccountId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Health check failed')
      }
      setHealthReport(data.report)
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Health check failed')
    } finally {
      setHealthLoading(false)
    }
  }

  async function handleSaveWizard(launchNow: boolean) {
    setWizardError(null)
    if (!targetRole.trim()) {
      setWizardError('Target Role is required.')
      return
    }
    if (offerBrief.trim().length < 15) {
      setWizardError('Offer Brief must be at least 15 characters so AI outreach stays strictly grounded.')
      return
    }
    if (launchNow && !emailAccountId) {
      setWizardError('Connect and select a sending email account before starting the agent.')
      return
    }

    setSavingWizard(true)
    try {
      const monthlyBudgetCents =
        monthlyBudgetDollars.trim() === ''
          ? null
          : Math.max(100, Math.round(Number(monthlyBudgetDollars) * 100))

      const desiredStatus = launchNow
        ? 'running'
        : dashboard?.agent?.status === 'running'
        ? 'running'
        : 'idle'

      const res = await fetch('/api/booked/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: agentName.trim() || 'Sales Agent',
          targetRole: targetRole.trim(),
          targetRegion: targetRegion.trim(),
          targetKeywords: targetKeywordsInput
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
          minScore,
          offerBrief: offerBrief.trim(),
          emailAccountId: emailAccountId || null,
          meetingPageId: meetingPageId || null,
          mode,
          dailyNewLeads,
          monthlyBudgetCents,
          timezone,
          companyAddress: companyAddress.trim() || null,
          autoWinDeal,
          status: desiredStatus,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save Booked Agent configuration')
      }
      setDashboard(data)
      setEditingWizard(false)
      setBannerMsg({
        kind: 'success',
        text: launchNow
          ? 'Booked Agent saved and set to Running!'
          : 'Booked Agent configuration saved.',
      })
    } catch (err) {
      setWizardError(err instanceof Error ? err.message : 'Failed to save configuration')
    } finally {
      setSavingWizard(false)
    }
  }

  // ── Dashboard Handlers ─────────────────────────────────────────────────────

  async function handleToggleAgentStatus() {
    if (!dashboard?.agent) return
    setTogglingStatus(true)
    setError(null)
    const nextStatus = dashboard.agent.status === 'running' ? 'paused' : 'running'
    try {
      const res = await fetch('/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || `Could not change status to ${nextStatus}`)
      }
      setDashboard(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update agent status')
    } finally {
      setTogglingStatus(false)
    }
  }

  async function handleRunTickNow() {
    setTicking(true)
    setError(null)
    try {
      const res = await fetch('/api/booked/agent/tick', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Agent tick failed')
      }
      const s = data.summary
      setBannerMsg({
        kind: 'info',
        text: `Tick finished: ${s?.leadsSeeded ?? 0} leads seeded, ${s?.runsExecuted ?? 0} runs executed.`,
      })
      await Promise.all([loadDashboard(), loadRuns(stepFilter)])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent tick failed')
    } finally {
      setTicking(false)
    }
  }

  async function handleTopUp(packCents: number) {
    setTopupLoadingCents(packCents)
    setError(null)
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packCents, returnPath: '/booked' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Could not start Stripe checkout')
      }
      window.location.assign(data.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start Stripe checkout')
      setTopupLoadingCents(null)
    }
  }

  // ── Run Drawer Action Handlers ─────────────────────────────────────────────

  async function handleConfirmReply(decision: 'confirm_interested' | 'mark_not_interested') {
    if (!selectedRunId) return
    setDetailActionBusy(decision)
    setDetailActionMsg(null)
    try {
      const res = await fetch(`/api/booked/runs/${encodeURIComponent(selectedRunId)}/confirm-reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Could not process reply review')
      }
      setDetailActionMsg({
        kind: 'ok',
        text:
          decision === 'confirm_interested'
            ? 'Confirmed positive reply ($2.00 charged) and queued booking response!'
            : 'Marked as not interested ($0 charged) and closed run.',
      })
      await Promise.all([loadRunDetail(selectedRunId), loadRuns(stepFilter), loadDashboard()])
    } catch (err) {
      setDetailActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Action failed',
      })
    } finally {
      setDetailActionBusy(null)
    }
  }

  async function handleReportNoShow() {
    if (!selectedRunId) return
    setDetailActionBusy('no_show')
    setDetailActionMsg(null)
    try {
      const res = await fetch(`/api/booked/runs/${encodeURIComponent(selectedRunId)}/no-show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Prospect did not attend booked meeting' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Could not report no-show')
      }
      setDetailActionMsg({ kind: 'ok', text: data.message || 'No-show recorded.' })
      await Promise.all([loadRunDetail(selectedRunId), loadRuns(stepFilter), loadDashboard()])
    } catch (err) {
      setDetailActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Could not report no-show',
      })
    } finally {
      setDetailActionBusy(null)
    }
  }

  async function handleDisputeOutcome(outcomeId: string) {
    if (!selectedRunId) return
    setDetailActionBusy(`refund:${outcomeId}`)
    setDetailActionMsg(null)
    try {
      const res = await fetch('/api/billing/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          outcomeId,
          reason: 'Disputed by customer from Booked run inspector',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || 'Refund request failed')
      }
      setDetailActionMsg({
        kind: 'ok',
        text: `Refunded ${formatDollars(data.refundCents ?? 0)} back to your credit balance.`,
      })
      await Promise.all([loadRunDetail(selectedRunId), loadRuns(stepFilter), loadDashboard()])
    } catch (err) {
      setDetailActionMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Refund failed',
      })
    } finally {
      setDetailActionBusy(null)
    }
  }

  // ── Loading State ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
        <div className="h-10 w-64 bg-gray-200 dark:bg-gray-800 rounded-lg animate-pulse" />
        <div className="h-28 bg-gray-100 dark:bg-gray-900 rounded-xl animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-24 bg-gray-100 dark:bg-gray-900 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    )
  }

  const showWizard = !dashboard?.agent || editingWizard

  // ── Render Setup Wizard ────────────────────────────────────────────────────

  if (showWizard && dashboard) {
    return (
      <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center flex-shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {dashboard.agent ? 'Configure Booked Agent' : 'Set Up Your Autonomous Sales Agent'}
                </h1>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                  Pay only for real outcomes: $0.05 researched lead · $2.00 positive reply · $25.00 verified meeting
                </p>
              </div>
            </div>
          </div>
          {dashboard.agent && (
            <button
              type="button"
              onClick={() => {
                populateFormFromPayload(dashboard)
                setEditingWizard(false)
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
            >
              <X className="w-4 h-4" />
              Back to Dashboard
            </button>
          )}
        </div>

        {wizardError && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/50 text-sm text-rose-700 dark:text-rose-300 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{wizardError}</span>
          </div>
        )}

        {/* Step 1: ICP & Lead Score Preview */}
        <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                1. Ideal Customer Profile (ICP) & Scoring Threshold
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Booked discovers public LinkedIn profiles via Exa and only researches prospects above your minimum score.
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800/50">
              Min Score: {minScore}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Agent Name
              </label>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="Outbound SDR Agent"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Target Role / Decision Maker *
              </label>
              <input
                type="text"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="VP of Sales, Founder, Head of Growth"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Target Geography
              </label>
              <input
                type="text"
                value={targetRegion}
                onChange={(e) => setTargetRegion(e.target.value)}
                placeholder="United States, UK, Bengaluru"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Industry / Signal Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={targetKeywordsInput}
                onChange={(e) => setTargetKeywordsInput(e.target.value)}
                placeholder="B2B SaaS, Series A, FinTech, Hiring SDRs"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="pt-1">
            <div className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-400 mb-1.5">
              <span>Minimum ICP Qualification Score (20 = broad, 55 = balanced, 75 = strict)</span>
              <span className="font-semibold text-gray-900 dark:text-gray-100">{minScore} / 100</span>
            </div>
            <input
              type="range"
              min={20}
              max={90}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
            <button
              type="button"
              onClick={handlePreviewSamples}
              disabled={previewLoading}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors disabled:opacity-50"
            >
              <Search className="w-3.5 h-3.5" />
              {previewLoading ? 'Sampling Live Prospects...' : 'Preview Sample Leads'}
            </button>
            {previewSamples && (
              <span className="text-xs text-gray-500 dark:text-gray-400">
                {previewSamples.filter((s) => s.score >= minScore).length} of {previewSamples.length} sample leads pass score {minScore}
              </span>
            )}
          </div>

          {previewError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{previewError}</p>
          )}

          {previewSamples && previewSamples.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              {previewSamples.slice(0, 6).map((sample, idx) => {
                const passes = sample.score >= minScore
                return (
                  <div
                    key={`${sample.url}-${idx}`}
                    className="p-3 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/60 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-gray-900 dark:text-gray-100 truncate">
                        {sample.name}
                      </p>
                      <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                        {sample.headline || sample.company || 'Public profile'}
                      </p>
                      {sample.location && (
                        <p className="text-[10px] text-gray-400 truncate mt-0.5">{sample.location}</p>
                      )}
                    </div>
                    <span
                      className={cn(
                        'text-[11px] font-semibold px-2 py-0.5 rounded-full flex-shrink-0',
                        passes ? statusBadgeClass('running') : statusBadgeClass('idle'),
                      )}
                    >
                      {sample.score} · {passes ? 'Qualifies' : 'Skip'}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* Step 2: Strict Grounding Offer Brief */}
        <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                2. Strict Offer Brief (Hallucination-Proof Grounding) *
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Every cold email, follow-up, and objection rebuttal is strictly constrained to facts in this brief. Never leave vague claims.
              </p>
            </div>
            <span className="text-xs text-gray-400">{offerBrief.trim().length} chars</span>
          </div>
          <textarea
            rows={4}
            value={offerBrief}
            onChange={(e) => setOfferBrief(e.target.value)}
            placeholder="Example: We help Series A-B B2B SaaS teams automate outbound SDR research and book qualified demos on autopilot. Pricing is $0.05/lead researched, $2/positive reply, and $25/held meeting with zero monthly retainer. Setup takes 10 minutes."
            className="w-full px-3 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </section>

        {/* Step 3: Sending Mailbox & Deliverability Health Check */}
        <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                3. Sending Mailbox & Deliverability Gate
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                SPF and DMARC must pass in production before autonomous sending starts. IMAP enables automatic reply classification.
              </p>
            </div>
            <Link
              href="/settings#email-accounts"
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
            >
              Manage Mailboxes <ExternalLink className="w-3 h-3" />
            </Link>
          </div>

          {dashboard.emailAccounts.length === 0 ? (
            <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <span>No sending email account connected yet. Connect a dedicated mailbox first.</span>
              <Link
                href="/settings#email-accounts"
                className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold"
              >
                Connect Mailbox
              </Link>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-3">
              <select
                value={emailAccountId}
                onChange={(e) => {
                  setEmailAccountId(e.target.value)
                  setHealthReport(null)
                }}
                className="flex-1 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="">Select a sending mailbox...</option>
                {dashboard.emailAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} ({acc.email}) · {acc.provider.toUpperCase()} · {acc.dailySendCount}/{acc.dailyLimit} today
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleRunHealthCheck}
                disabled={!emailAccountId || healthLoading}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100 disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {healthLoading ? 'Checking DNS & Auth...' : 'Run Health Check'}
              </button>
            </div>
          )}

          {healthError && <p className="text-xs text-rose-600 dark:text-rose-400">{healthError}</p>}

          {healthReport && (
            <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/60 space-y-3">
              <div className="flex flex-wrap gap-2">
                <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(healthReport.dns.spf ? 'running' : 'failed'))}>
                  SPF: {healthReport.dns.spf ? 'Pass' : 'Missing'}
                </span>
                <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(healthReport.dns.dmarc ? 'running' : 'failed'))}>
                  DMARC: {healthReport.dns.dmarc ? 'Pass' : 'Missing'}
                </span>
                <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(healthReport.dns.dkim === 'pass' ? 'running' : 'paused'))}>
                  DKIM: {healthReport.dns.dkim === 'pass' ? `Pass (${healthReport.dns.dkimSelector})` : 'Custom / Unverified'}
                </span>
                <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(healthReport.smtp.ok ? 'running' : 'failed'))}>
                  SMTP/ESP: {healthReport.smtp.ok ? 'Connected' : 'Failed'}
                </span>
                <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(healthReport.imap.ok ? 'running' : 'paused'))}>
                  IMAP: {healthReport.imap.ok ? 'Connected' : healthReport.imap.configured ? 'Error' : 'Not Configured'}
                </span>
              </div>
              {healthReport.blockers.length > 0 && (
                <ul className="text-xs text-rose-600 dark:text-rose-400 space-y-1 list-disc list-inside">
                  {healthReport.blockers.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
              {healthReport.warnings.length > 0 && (
                <ul className="text-xs text-amber-700 dark:text-amber-400 space-y-1 list-disc list-inside">
                  {healthReport.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* Step 4: Mode, Booking Link, Guardrails */}
        <section className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-900 dark:text-gray-100">
            4. Sending Mode, Calendar & Budget Guardrails
          </h2>

          {/* Mode radio cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setMode('approve')}
              className={cn(
                'text-left p-3.5 rounded-xl border transition-all',
                mode === 'approve'
                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 ring-1 ring-blue-600'
                  : 'border-gray-200 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Approval Mode
                </span>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800/50">
                  Recommended First 2 Weeks
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Agent researches leads and writes drafts into Outreach Queue for 1-click human approval before sending.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setMode('autopilot')}
              className={cn(
                'text-left p-3.5 rounded-xl border transition-all',
                mode === 'autopilot'
                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 ring-1 ring-blue-600'
                  : 'border-gray-200 dark:border-gray-800 hover:border-gray-300 dark:hover:border-gray-700',
              )}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                  Full Autopilot
                </span>
                <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Validated drafts, follow-ups, objection replies, and signed booking links send automatically during business hours.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Daily New Leads Cap
              </label>
              <input
                type="number"
                min={1}
                max={200}
                value={dailyNewLeads}
                onChange={(e) => setDailyNewLeads(Number(e.target.value) || 20)}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Monthly Spend Cap ($ USD, optional)
              </label>
              <input
                type="number"
                min={5}
                placeholder="No cap (uses credit balance)"
                value={monthlyBudgetDollars}
                onChange={(e) => setMonthlyBudgetDollars(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                Sending Window Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                  Booking Page Link
                </label>
                <Link href="/bookings" className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline">
                  Configure Availability
                </Link>
              </div>
              {dashboard.meetingPage ? (
                <div className="px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 text-xs text-gray-700 dark:text-gray-300 flex items-center justify-between">
                  <span className="truncate">
                    /meet/{dashboard.meetingPage.slug} ({dashboard.meetingPage.duration}m)
                  </span>
                  <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-semibold', statusBadgeClass(dashboard.meetingPage.active ? 'running' : 'paused'))}>
                    {dashboard.meetingPage.active ? 'Active' : 'Inactive'}
                  </span>
                </div>
              ) : (
                <div className="px-3 py-2 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 text-xs text-gray-500">
                  Auto-provisioned on first positive reply (or customize in Bookings)
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                CAN-SPAM Physical Mailing Address
              </label>
              <input
                type="text"
                value={companyAddress}
                onChange={(e) => setCompanyAddress(e.target.value)}
                placeholder="123 Market St, Suite 400, San Francisco, CA"
                className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 pt-1 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoWinDeal}
              onChange={(e) => setAutoWinDeal(e.target.checked)}
              className="rounded border-gray-300 text-blue-600 focus:ring-blue-600"
            />
            <span className="text-xs text-gray-700 dark:text-gray-300">
              Automatically move CRM Deal to <strong>Won</strong> (instead of <strong>Meeting held</strong>) once 48h meeting verification completes
            </span>
          </label>
        </section>

        {/* Wizard Footer Buttons */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 pb-8">
          <button
            type="button"
            disabled={savingWizard}
            onClick={() => handleSaveWizard(false)}
            className="px-4 py-2.5 rounded-lg text-sm font-semibold border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            {savingWizard ? 'Saving...' : 'Save Configuration'}
          </button>
          <button
            type="button"
            disabled={savingWizard}
            onClick={() => handleSaveWizard(true)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            {savingWizard ? 'Launching...' : 'Save & Launch Agent'}
          </button>
        </div>
      </div>
    )
  }

  if (!dashboard || !dashboard.agent) {
    return (
      <div className="p-6 max-w-2xl mx-auto text-center space-y-3">
        <p className="text-sm text-rose-600 dark:text-rose-400">{error || 'Unable to load Booked Agent.'}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    )
  }

  const { agent, billing, funnel, heartbeat } = dashboard

  // ── Render Agent Dashboard ─────────────────────────────────────────────────

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5">
      {/* Banner notifications */}
      {bannerMsg && (
        <div
          className={cn(
            'p-3.5 rounded-xl text-sm flex items-center justify-between gap-3',
            bannerMsg.kind === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300'
              : 'bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/50 text-blue-800 dark:text-blue-300',
          )}
        >
          <span>{bannerMsg.text}</span>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-current opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/50 text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {heartbeat.killed && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/50 text-xs sm:text-sm text-rose-700 dark:text-rose-300 flex items-center gap-2.5">
          <ShieldAlert className="w-4 h-4 flex-shrink-0" />
          <span>
            Global maintenance switch (<code>BOOKED_ENABLED=false</code>) is active — background execution is temporarily paused.
          </span>
        </div>
      )}

      {heartbeat.stale && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-xs sm:text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
          <Clock className="w-4 h-4 flex-shrink-0" />
          <span>
            Scheduler heartbeat was {heartbeat.minutesAgo} minutes ago (&gt;20 min). Click <strong>Run Tick Now</strong> to trigger an immediate cycle.
          </span>
        </div>
      )}

      {agent.pausedReason && agent.status !== 'running' && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/50 text-xs sm:text-sm text-amber-800 dark:text-amber-300 flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>
            <strong>Agent Paused:</strong> {agent.pausedReason}
          </span>
        </div>
      )}

      {/* Top Header */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-gray-100 truncate">
              {agent.name}
            </h1>
            <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize', statusBadgeClass(agent.status))}>
              {agent.status.replace(/_/g, ' ')}
            </span>
            <span className="text-xs font-medium px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800/50">
              {agent.mode === 'autopilot' ? 'Full Autopilot' : 'Approval Mode'}
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
            ICP: <strong>{agent.targetRole}</strong>
            {agent.targetRegion ? ` · ${agent.targetRegion}` : ''} · Min Score {agent.minScore} · Cap {agent.dailyNewLeads}/day
          </p>
          <p className="text-[11px] text-gray-400 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            {heartbeat.minutesAgo !== null
              ? `Last scheduler tick: ${heartbeat.minutesAgo === 0 ? 'just now' : `${heartbeat.minutesAgo}m ago`}`
              : 'Awaiting first scheduler tick'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={togglingStatus}
            onClick={handleToggleAgentStatus}
            className={cn(
              'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-colors disabled:opacity-50',
              agent.status === 'running'
                ? 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-800/50'
                : 'bg-blue-600 hover:bg-blue-700 text-white',
            )}
          >
            {agent.status === 'running' ? (
              <>
                <Pause className="w-4 h-4" />
                {togglingStatus ? 'Pausing...' : 'Pause Agent'}
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                {togglingStatus ? 'Starting...' : 'Start / Resume'}
              </>
            )}
          </button>

          <button
            type="button"
            disabled={ticking}
            onClick={handleRunTickNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            <RefreshCw className={cn('w-4 h-4', ticking && 'animate-spin')} />
            {ticking ? 'Running...' : 'Run Tick Now'}
          </button>

          <button
            type="button"
            onClick={() => setEditingWizard(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
          >
            <Settings2 className="w-4 h-4" />
            Configure
          </button>
        </div>
      </div>

      {/* Prepaid Credit Balance & Top-Up Bar */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                Prepaid Outcome Balance
              </span>
              <span className="text-base sm:text-lg font-bold text-gray-900 dark:text-gray-100">
                {formatDollars(billing.creditBalanceCents)}
              </span>
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              Rates: {formatDollars(billing.pricesCents.lead_researched)} researched ·{' '}
              {formatDollars(billing.pricesCents.positive_reply)} positive reply ·{' '}
              {formatDollars(billing.pricesCents.meeting_verified)} verified held meeting
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[5000, 10000, 25000].map((packCents) => (
            <button
              key={packCents}
              type="button"
              disabled={topupLoadingCents !== null}
              onClick={() => handleTopUp(packCents)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 dark:text-blue-300 dark:border-blue-800/50 disabled:opacity-50"
            >
              {topupLoadingCents === packCents ? 'Redirecting...' : `+$${packCents / 100}`}
            </button>
          ))}
          <Link
            href="/settings#billing"
            className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 inline-flex items-center gap-1"
          >
            Ledger &Invoices <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Action Queues (Approval Queue + Human Reply Review Queue) */}
      {(funnel.awaitingApproval > 0 || funnel.needsReview > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {funnel.awaitingApproval > 0 && (
            <Link
              href="/outreach-queue"
              className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 flex items-center justify-between gap-3 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors"
            >
              <div>
                <p className="text-sm font-semibold text-blue-900 dark:text-blue-200">
                  {funnel.awaitingApproval} Draft{funnel.awaitingApproval === 1 ? '' : 's'} Awaiting Approval
                </p>
                <p className="text-xs text-blue-700 dark:text-blue-400">
                  Review & approve grounded cold emails in Outreach Queue
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
            </Link>
          )}

          {funnel.needsReview > 0 && (
            <button
              type="button"
              onClick={() => setStepFilter('needs_review')}
              className="text-left p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-center justify-between gap-3 hover:bg-amber-50 dark:hover:bg-amber-950/50 transition-colors"
            >
              <div>
                <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  {funnel.needsReview} Repl{funnel.needsReview === 1 ? 'y Needs' : 'ies Need'} Human Confirmation
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Low-confidence AI classifications paused before charging $2.00
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" />
            </button>
          )}
        </div>
      )}

      {/* 6-Stage Outcome Funnel */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: '1. Researched', count: funnel.researched.count, spend: funnel.researched.spendCents, billed: true },
          { label: '2. Sent', count: funnel.sent.count, spend: 0, billed: false },
          { label: '3. Replied', count: funnel.replied.count, spend: 0, billed: false },
          { label: '4. Positive', count: funnel.positive.count, spend: funnel.positive.spendCents, billed: true },
          { label: '5. Booked', count: funnel.booked.count, spend: 0, billed: false },
          { label: '6. Held (48h)', count: funnel.held.count, spend: funnel.held.spendCents, billed: true },
        ].map((stage) => (
          <div
            key={stage.label}
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3.5 space-y-1"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
              {stage.label}
            </p>
            <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{stage.count}</p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {stage.billed ? `${formatDollars(stage.spend)} billed` : 'Included ($0)'}
            </p>
          </div>
        ))}
      </div>

      {/* Runs Filter Tabs + Table */}
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-3 overflow-x-auto">
          <div className="flex items-center gap-1.5 min-w-max">
            {STEP_FILTERS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setStepFilter(tab.key)}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap',
                  stepFilter === tab.key
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-gray-400 whitespace-nowrap">{runsTotal} runs</span>
        </div>

        {runsLoading ? (
          <div className="p-8 text-center text-sm text-gray-400">Loading agent runs...</div>
        ) : runs.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
              No runs match this filter yet.
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Start your agent or click <strong>Run Tick Now</strong> to discover and score matching prospects.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-gray-100 dark:border-gray-800 text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                  <th className="py-3 px-4">Prospect</th>
                  <th className="py-3 px-4">Stage & Status</th>
                  <th className="py-3 px-4">Reply Signal</th>
                  <th className="py-3 px-4">Outcomes Charged</th>
                  <th className="py-3 px-4 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                {runs.map((run) => {
                  const fullName =
                    [run.lead.firstName, run.lead.lastName].filter(Boolean).join(' ') || 'Prospect'
                  const chargedCents = run.outcomes
                    .filter((o) => o.status === 'charged')
                    .reduce((acc, o) => acc + o.amountCents, 0)

                  return (
                    <tr
                      key={run.id}
                      onClick={() => setSelectedRunId(run.id)}
                      className="hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="font-medium text-gray-900 dark:text-gray-100 flex items-center gap-2">
                          <span>{fullName}</span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                            ICP {run.lead.score}
                          </span>
                        </div>
                        <div className="text-xs text-gray-500 dark:text-gray-400 truncate max-w-[240px]">
                          {run.lead.company ? `${run.lead.company} · ` : ''}
                          {run.lead.email || 'Pending email enrichment'}
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={cn('text-[11px] font-semibold px-2 py-0.5 rounded-full', statusBadgeClass(run.status))}>
                            {run.status}
                          </span>
                          <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                            {formatStepLabel(run.currentStep)}
                          </span>
                        </div>
                        {run.error && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 truncate max-w-[220px] mt-0.5">
                            {run.error}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        {run.replyClass ? (
                          <div>
                            <span
                              className={cn(
                                'text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize',
                                statusBadgeClass(run.replyClass === 'interested' ? 'running' : 'paused'),
                              )}
                            >
                              {run.replyClass.replace(/_/g, ' ')}
                              {run.replyConfidence !== null
                                ? ` (${Math.round(run.replyConfidence * 100)}%)`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-gray-400">
                            {run.followUpsSent > 0 ? `${run.followUpsSent} follow-up(s) sent` : '—'}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <span className="text-xs font-semibold text-gray-900 dark:text-gray-100">
                          {formatDollars(chargedCents)}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setSelectedRunId(run.id)
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/30"
                        >
                          Timeline <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Slide-Over Run Inspector Drawer */}
      {selectedRunId && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
          <div className="w-full max-w-2xl bg-white dark:bg-gray-950 h-full shadow-2xl border-l border-gray-200 dark:border-gray-800 flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="px-4 sm:px-6 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-gray-900 dark:text-gray-100 truncate">
                  {runDetail
                    ? [runDetail.run.lead.firstName, runDetail.run.lead.lastName]
                        .filter(Boolean)
                        .join(' ') || 'Prospect Run'
                    : 'Loading Run...'}
                </h2>
                {runDetail && (
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    {runDetail.run.lead.headline || runDetail.run.lead.company || runDetail.run.lead.email}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedRunId(null)
                  setRunDetail(null)
                }}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label="Close drawer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {detailActionMsg && (
                <div
                  className={cn(
                    'p-3 rounded-xl text-xs font-medium',
                    detailActionMsg.kind === 'ok'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800/50'
                      : 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/50',
                  )}
                >
                  {detailActionMsg.text}
                </div>
              )}

              {detailLoading || !runDetail ? (
                <div className="py-12 text-center text-sm text-gray-400">Loading timeline & messages...</div>
              ) : (
                <>
                  {/* Summary Pills */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('text-xs font-semibold px-2.5 py-0.5 rounded-full', statusBadgeClass(runDetail.run.status))}>
                      Status: {runDetail.run.status}
                    </span>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800/50">
                      Step: {formatStepLabel(runDetail.run.currentStep)}
                    </span>
                    {runDetail.run.lead.linkedinUrl && (
                      <a
                        href={runDetail.run.lead.linkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                      >
                        LinkedIn Profile <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  {/* Human Review Action Box */}
                  {runDetail.run.status === 'paused' && runDetail.run.replyBody && (
                    <div className="p-4 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 space-y-3">
                      <div>
                        <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                          Human Reply Review Required
                        </h3>
                        <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                          AI classified this reply as <strong>{runDetail.run.replyClass ?? 'other'}</strong>
                          {runDetail.run.replyReason ? ` — "${runDetail.run.replyReason}"` : ''}. Confirm before charging $2.00 and sending your booking link.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={detailActionBusy !== null}
                          onClick={() => handleConfirmReply('confirm_interested')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          {detailActionBusy === 'confirm_interested'
                            ? 'Confirming...'
                            : 'Confirm Positive Reply ($2.00)'}
                        </button>
                        <button
                          type="button"
                          disabled={detailActionBusy !== null}
                          onClick={() => handleConfirmReply('mark_not_interested')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-900 disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          {detailActionBusy === 'mark_not_interested'
                            ? 'Closing...'
                            : 'Dismiss / Not Interested ($0)'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Booking & No-Show Protection Box */}
                  {runDetail.booking && (
                    <div className="p-4 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-900/60 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                          <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                            Meeting Scheduled: {new Date(runDetail.booking.startAt).toLocaleString()}
                          </span>
                        </div>
                        <span className={cn('text-[11px] font-semibold px-2 py-0.5 rounded-full', statusBadgeClass(runDetail.booking.status))}>
                          {runDetail.booking.noShowAt ? 'No-Show' : runDetail.booking.status}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        48h verification window protects you from no-shows and cancellations before $25.00 is settled.
                      </p>
                      {!runDetail.booking.noShowAt && !runDetail.run.noShowReportedAt && (
                        <button
                          type="button"
                          disabled={detailActionBusy !== null}
                          onClick={handleReportNoShow}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/50 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {detailActionBusy === 'no_show' ? 'Reporting...' : 'Report Prospect No-Show'}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Pending Drafts Callout */}
                  {runDetail.pendingDrafts.length > 0 && (
                    <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800/50 bg-blue-50/50 dark:bg-blue-950/30 flex items-center justify-between gap-3">
                      <span className="text-xs text-blue-800 dark:text-blue-300">
                        {runDetail.pendingDrafts.length} draft awaiting approval in Outreach Queue
                      </span>
                      <Link
                        href="/outreach-queue"
                        className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Review Draft →
                      </Link>
                    </div>
                  )}

                  {/* Billed Outcomes & 7-Day Dispute Controls */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      Billed Outcomes
                    </h3>
                    {runDetail.run.outcomes.length === 0 ? (
                      <p className="text-xs text-gray-500">No billable outcomes recorded on this run yet.</p>
                    ) : (
                      <div className="space-y-2">
                        {runDetail.run.outcomes.map((o) => {
                          const canDispute = o.status === 'charged' && isWithinSevenDays(o.createdAt)
                          return (
                            <div
                              key={o.id}
                              className="p-3 rounded-lg border border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-semibold text-gray-900 dark:text-gray-100">
                                    {formatStepLabel(o.type)} · {formatDollars(o.amountCents)}
                                  </span>
                                  <span className={cn('text-[10px] font-semibold px-2 py-0.5 rounded-full', statusBadgeClass(o.status))}>
                                    {o.status}
                                  </span>
                                </div>
                                <p className="text-[11px] text-gray-400">
                                  {new Date(o.createdAt).toLocaleString()}
                                </p>
                              </div>
                              {canDispute && (
                                <button
                                  type="button"
                                  disabled={detailActionBusy !== null}
                                  onClick={() => handleDisputeOutcome(o.id)}
                                  className="px-2.5 py-1 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/30 border border-rose-200 dark:border-rose-800/50 disabled:opacity-50"
                                >
                                  {detailActionBusy === `refund:${o.id}` ? 'Refunding...' : 'Dispute / Refund'}
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  {/* Email Thread */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      Messages & Prospect Reply
                    </h3>
                    {runDetail.emails.length === 0 && !runDetail.run.replyBody ? (
                      <p className="text-xs text-gray-500">No emails sent yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {runDetail.emails.map((em) => (
                          <div
                            key={em.id}
                            className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                                <Mail className="w-3.5 h-3.5 text-blue-600" />
                                {em.subject}
                              </span>
                              <span className="text-[11px] text-gray-400">
                                {new Date(em.sentAt).toLocaleString()}
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
                              {em.body}
                            </p>
                          </div>
                        ))}

                        {runDetail.run.replyBody && (
                          <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800/50 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                                Prospect Reply ({runDetail.run.replyClass ?? 'unclassified'})
                              </span>
                            </div>
                            <p className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                              {runDetail.run.replyBody}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* AgentEvent Audit Log */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                      State Machine Timeline ({runDetail.run.events.length})
                    </h3>
                    <div className="space-y-2">
                      {runDetail.run.events.map((ev) => {
                        const p = ev.payload ?? {}
                        const fromStep = typeof p.fromStep === 'string' ? p.fromStep : null
                        const toStep = typeof p.toStep === 'string' ? p.toStep : null
                        const note =
                          typeof p.note === 'string'
                            ? p.note
                            : typeof p.reason === 'string'
                            ? p.reason
                            : typeof p.error === 'string'
                            ? p.error
                            : typeof p.label === 'string'
                            ? `Label: ${p.label}`
                            : null
                        return (
                          <div
                            key={ev.id}
                            className="flex items-start gap-2.5 text-xs p-2.5 rounded-lg bg-gray-50 dark:bg-gray-900/60 border border-gray-100 dark:border-gray-800"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-gray-900 dark:text-gray-100">
                                  {formatStepLabel(ev.type)}
                                  {toStep ? ` · ${fromStep ? `${fromStep} → ` : ''}${toStep}` : ''}
                                </span>
                                <span className="text-[10px] text-gray-400 whitespace-nowrap">
                                  {new Date(ev.createdAt).toLocaleString()}
                                </span>
                              </div>
                              {note && (
                                <p className="text-gray-500 dark:text-gray-400 mt-0.5 break-words">{note}</p>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
