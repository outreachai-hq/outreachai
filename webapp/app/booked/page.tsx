'use client'

import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Bot,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  // CreditCard, // PAYMENTS OFF
  ExternalLink,
  Info,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Play,
  Square,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react'
import AppShell from '@/components/AppShell'
import { ConnectEmailForm } from '@/components/ConnectEmailForm'
import { useToast } from '@/components/ToastProvider'
import WhatsAppMediaBar, { type WaAttachedMedia } from '@/components/WhatsAppMediaBar'
import { BookedWizard } from '@/components/booked/BookedWizard'
import { BookedRunDrawer } from '@/components/booked/BookedRunDrawer'
import { LinkedInAutopilotBanner } from '@/components/LinkedInAutopilotBanner'
import {
  type AutopilotBatchState,
  ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
  loadAutopilotBatchFromSession,
  saveAutopilotBatchToSession,
  startOneClickLinkedInAutopilot,
  triggerExtensionAutopilot,
} from '@/lib/linkedinAutopilotClient'
import { track } from '@/lib/analytics'
import { CHROME_STORE_URL } from '@/lib/extension'
import type {
  AgentRunSummary,
  AutoOutreachSummary,
  BookedDashboardData,
} from '@/components/booked/types'

// Steps where the first cold email has not gone out yet (mirrors /api/booked/blast).
const UNSENT_EMAIL_STEPS = new Set(['research', 'draft', 'awaiting_approval', 'send', 'failed'])

// Runs in these steps already replied, booked or ended — a cold message would be wrong.
const NO_DM_STEPS = new Set([
  'reply_received',
  'classifying',
  'handling_objection',
  'booking',
  'meeting_proposed',
  'meeting_verified',
  'completed',
  'closed',
])

const FUNNEL_LABELS: Array<{ key: string; label: string }> = [
  { key: 'research', label: 'Researching' },
  { key: 'draft', label: 'Drafting' },
  { key: 'awaiting_approval', label: 'Approval Queue' },
  { key: 'send', label: 'Ready to Send' },
  { key: 'waiting_reply', label: 'Waiting Reply' },
  { key: 'reply_received', label: 'Reply Received' },
  { key: 'classifying', label: 'Classifying' },
  { key: 'handling_objection', label: 'Rebuttal' },
  { key: 'booking', label: 'Booking' },
  { key: 'meeting_proposed', label: 'Meeting Pending' },
  { key: 'meeting_verified', label: 'Verified' },
  { key: 'completed', label: 'Completed' },
  { key: 'closed', label: 'Closed' },
  { key: 'failed', label: 'Failed' },
]

const STEP_LABEL: Record<string, string> = Object.fromEntries(
  FUNNEL_LABELS.map((f) => [f.key, f.label]),
)

interface RunReport extends AutoOutreachSummary {
  found: number
  linkedinStarted: boolean
  /** Steps the server cut short at its 60 s limit. Work done before that is saved. */
  cutOff: number
  stopped: boolean
  targetReached: boolean
  dailyTarget: number
}

interface AgentCallResult {
  ok: boolean
  /** The server gave up (60 s limit / gateway error / network drop) before answering. */
  cutOff: boolean
  error: string | null
  json: Record<string, unknown> & {
    result?: AutoOutreachSummary
    tick?: { killed?: boolean; researched?: number }
    leadsToday?: number
    dailyTarget?: number
  }
}

/**
 * One Run step on the server. A request the server cut off at its time limit comes
 * back as an HTML/text error page, not JSON: that's reported as `cutOff`, so the run
 * carries on instead of showing a vague "Could not run the agent".
 */
async function callAgentAction(action: 'run_now' | 'auto_outreach'): Promise<AgentCallResult> {
  try {
    const res = await fetch('/api/booked/agent', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    })
    const text = await res.text()
    let json: AgentCallResult['json'] = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = {}
    }
    if (res.ok) return { ok: true, cutOff: false, error: null, json }
    const serverError = typeof json.error === 'string' ? json.error : null
    const cutOff = !serverError && (res.status >= 500 || res.status === 408)
    return {
      ok: false,
      cutOff,
      error: serverError ?? (cutOff ? null : `The server answered with an error (${res.status}).`),
      json,
    }
  } catch {
    return { ok: false, cutOff: true, error: null, json: {} }
  }
}

/** Every Run step is safe to repeat, so a step the server cut short is tried once more. */
async function callAgentActionWithRetry(action: 'run_now' | 'auto_outreach'): Promise<AgentCallResult> {
  const first = await callAgentAction(action)
  if (first.ok || !first.cutOff) return first
  return callAgentAction(action)
}

function emptySummary(): AutoOutreachSummary {
  return {
    unlocked: 0,
    unlockedCents: 0,
    lockedNoCredits: 0,
    emailsSent: 0,
    emailsLeft: 0,
    emailErrors: [],
    emailNeedsSetup: false,
    whatsappQueued: 0,
    whatsappNotConnected: 0,
    whatsappError: null,
    linkedinQueued: 0,
    linkedinItems: [],
    more: false,
  }
}

/** Adds one auto_outreach pass to the running total. Counts that each pass recomputes come from the latest pass. */
function mergeSummary(total: AutoOutreachSummary, pass: AutoOutreachSummary): AutoOutreachSummary {
  return {
    unlocked: total.unlocked + pass.unlocked,
    unlockedCents: total.unlockedCents + pass.unlockedCents,
    lockedNoCredits: pass.lockedNoCredits,
    emailsSent: total.emailsSent + pass.emailsSent,
    emailsLeft: pass.emailsLeft,
    emailErrors: Array.from(new Set([...total.emailErrors, ...pass.emailErrors])).slice(0, 5),
    emailNeedsSetup: pass.emailNeedsSetup,
    whatsappQueued: total.whatsappQueued + pass.whatsappQueued,
    whatsappNotConnected: Math.max(total.whatsappNotConnected, pass.whatsappNotConnected),
    whatsappError: pass.whatsappError ?? total.whatsappError,
    linkedinQueued: total.linkedinQueued + pass.linkedinQueued,
    linkedinItems: [...total.linkedinItems, ...pass.linkedinItems],
    more: pass.more,
  }
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

function ReportLine({ tone, children }: { tone: 'ok' | 'warn' | 'info'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'warn' ? AlertTriangle : Info
  const color =
    tone === 'ok' ? 'text-emerald-600' : tone === 'warn' ? 'text-amber-600' : 'text-blue-600'
  return (
    <li className="flex items-start gap-2">
      <Icon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${color}`} />
      <span>{children}</span>
    </li>
  )
}

function ChannelChip({
  label,
  state,
}: {
  label: string
  state: 'sent' | 'queued' | 'failed'
}) {
  const style =
    state === 'sent'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800/50'
      : state === 'queued'
        ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800/50'
        : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/30 dark:text-rose-400 dark:border-rose-800/50'
  const word = state === 'sent' ? 'sent' : state === 'queued' ? 'queued' : 'failed'
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${style}`}>
      {label} {word}
    </span>
  )
}

function formatRelativeAge(iso: string | null): string {
  if (!iso) return 'Never ran'
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000))
  if (diffMin < 1) return 'Just now'
  if (diffMin < 60) return `${diffMin}m ago`
  const hrs = Math.floor(diffMin / 60)
  return `${hrs}h ${diffMin % 60}m ago`
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    running: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
    paused: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
    out_of_credits: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300',
    idle: 'bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300',
  }
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
        map[status] || map.idle
      }`}
    >
      {/* PAYMENTS OFF: agents that stopped for lack of credits just show as paused */}
      {status === 'out_of_credits' ? 'paused' : status.replace(/_/g, ' ')}
    </span>
  )
}

function formatFriendlyRunError(raw: string | null): string | null {
  if (!raw) return null
  if (/401|authentication_error|invalid x-api-key|No AI provider/i.test(raw)) {
    return 'Ready to send — click "Run Agent" above to message this lead.'
  }
  return raw.length > 120 ? `${raw.slice(0, 117)}…` : raw
}

interface PreparedEmailDraft {
  runId: string
  leadName: string
  company: string | null
  to: string
  subject: string
  body: string
}

export default function BookedPage() {
  const { toast } = useToast()
  const [dash, setDash] = useState<BookedDashboardData | null>(null)
  const [runs, setRuns] = useState<AgentRunSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [emailSetupBanner, setEmailSetupBanner] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [autopilotBatch, setAutopilotBatch] = useState<AutopilotBatchState | null>(null)
  const [runProgress, setRunProgress] = useState<string | null>(null)
  const [runReport, setRunReport] = useState<RunReport | null>(null)
  const [waConnected, setWaConnected] = useState<boolean | null>(null)

  const [editingWizard, setEditingWizard] = useState(false)
  const [activeTab, setActiveTab] = useState<'runs' | 'outcomes'>('runs')
  const [stepFilter, setStepFilter] = useState<string>('all')
  const [searchQ, setSearchQ] = useState('')
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)

  // Quick Email Send & Connect Modal (always visible on screen even when scrolled down!)
  const [quickEmailDrafts, setQuickEmailDrafts] = useState<PreparedEmailDraft[]>([])
  const [quickEmailIndex, setQuickEmailIndex] = useState(0)
  const [quickEmailTab, setQuickEmailTab] = useState<'gmail' | 'connect'>('gmail')
  const [pendingEmailRunIds, setPendingEmailRunIds] = useState<string[] | undefined>(undefined)
  const [editSubject, setEditSubject] = useState('')
  const [editBody, setEditBody] = useState('')
  const [copiedQuickEmail, setCopiedQuickEmail] = useState(false)
  const [smtpFallbackReason, setSmtpFallbackReason] = useState<string | null>(null)

  // Quick WhatsApp Send Modal (Baileys embedded + wa.me instant fallback)
  const [waModal, setWaModal] = useState<{
    runId: string
    leadName: string
    company: string | null
    phone: string
    message: string
  } | null>(null)
  const [waModalMedia, setWaModalMedia] = useState<WaAttachedMedia | null>(null)

  useEffect(() => {
    setAutopilotBatch(loadAutopilotBatchFromSession())
    // Shown in the "How Run Now works" strip so the user knows WhatsApp will be used.
    fetch('/api/settings/whatsapp/phone')
      .then((r) => (r.ok ? r.json() : null))
      .then((phones) => {
        if (Array.isArray(phones)) {
          setWaConnected(phones.some((p: { wa_state?: string }) => p.wa_state === 'CONNECTED'))
        }
      })
      .catch(() => {})
  }, [])

  const refreshAll = useCallback(async (step = stepFilter, query = searchQ) => {
    try {
      const [agentRes, runsRes] = await Promise.all([
        fetch('/api/booked/agent'),
        fetch(`/api/booked/runs?step=${encodeURIComponent(step)}&q=${encodeURIComponent(query)}`),
      ])
      const agentJson = await agentRes.json()
      const runsJson = await runsRes.json()
      if (!agentRes.ok) {
        setError(agentJson.error || 'Could not load the Automate Agent')
        return
      }
      setDash(agentJson)
      setRuns(runsJson.runs ?? [])
      setError(null)
    } catch {
      setError('Network error loading the Automate Agent')
    } finally {
      setLoading(false)
    }
  }, [stepFilter, searchQ])

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/booked/agent').then(async (r) => ({ ok: r.ok, data: await r.json() })),
      fetch(`/api/booked/runs?step=${encodeURIComponent(stepFilter)}&q=${encodeURIComponent(searchQ)}`).then(
        async (r) => ({ ok: r.ok, data: await r.json() }),
      ),
    ])
      .then(([agentRes, runsRes]) => {
        if (!active) return
        if (!agentRes.ok) {
          setError(agentRes.data.error || 'Could not load the Automate Agent')
        } else {
          setDash(agentRes.data)
          setRuns(runsRes.data.runs ?? [])
          setError(null)
        }
      })
      .catch(() => {
        if (active) setError('Network error loading the Automate Agent')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [stepFilter, searchQ])

  // The agent sends from its pinned mailbox; falls back to the first one when unset/removed.
  const senderId =
    dash?.emailAccounts.find((a) => a.id === dash.agent?.emailAccountId)?.id ?? dash?.emailAccounts[0]?.id ?? ''

  async function changeSender(emailAccountId: string) {
    setBusyAction('set_sender')
    setError(null)
    try {
      const res = await fetch('/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_sender', emailAccountId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Could not change the sending mailbox')
        return
      }
      const picked = dash?.emailAccounts.find((a) => a.id === emailAccountId)
      setActionMsg(`Emails will now be sent from ${picked?.email ?? 'the selected mailbox'}.`)
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function runAgentCommand(action: 'start' | 'pause' | 'resume') {
    setBusyAction(action)
    setActionMsg(null)
    setError(null)
    try {
      const res = await fetch('/api/booked/agent', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || `Could not ${action} the agent`)
        return
      }
      await refreshAll()
    } catch {
      setError('Network error executing agent command')
    } finally {
      setBusyAction(null)
    }
  }

  // Set by the Stop button; the run ends after the step that is running finishes.
  const stopRequested = useRef(false)

  /**
   * The one Run Agent button. It picks up where the last run left off:
   *   1. unlock and contact every lead that was already found but not contacted yet,
   *   2. find new leads, only while today's target isn't reached,
   *   3. unlock and contact those new leads.
   * Every step is saved on the server as it happens, so stopping (or a step the
   * server cut short) never loses work: the next click simply continues.
   */
  async function handleRunNow() {
    stopRequested.current = false
    setBusyAction('run_now')
    setActionMsg(null)
    setError(null)
    setRunReport(null)
    setEmailSetupBanner(false)

    let total = emptySummary()
    let found = 0
    let cutOff = 0
    let fatal: string | null = null
    let targetReached = false
    let dailyTarget = 0

    // Unlock + email / WhatsApp / LinkedIn for every lead that still needs it.
    const contactEveryone = async (step: string) => {
      for (let pass = 0; pass < 15; pass++) {
        if (stopRequested.current) return
        setRunProgress(
          total.emailsSent > 0 ? `${step} ${plural(total.emailsSent, 'email')} sent so far…` : `${step}…`,
        )
        const out = await callAgentActionWithRetry('auto_outreach')
        if (!out.ok || !out.json.result) {
          if (out.cutOff) cutOff++
          else fatal = out.error || 'Could not contact the leads'
          return
        }
        total = mergeSummary(total, out.json.result)
        if (!total.more) return
        await refreshAll()
      }
    }

    try {
      // 1. Leads found earlier that were never contacted (e.g. the last run stopped halfway).
      await contactEveryone('Step 1 of 3: unlocking and contacting the leads you already found')

      // 2. New leads, only while today's target isn't reached yet.
      for (let pass = 0; pass < 4 && !fatal && !stopRequested.current; pass++) {
        setRunProgress(
          found > 0 ? `Step 2 of 3: finding new leads… ${found} found so far` : 'Step 2 of 3: finding new leads…',
        )
        const out = await callAgentActionWithRetry('run_now')
        if (!out.ok) {
          if (out.cutOff) cutOff++
          else fatal = out.error || 'Could not search for new leads'
          break
        }
        if (out.json.tick?.killed) {
          fatal = 'The agent service is switched off right now (BOOKED_ENABLED=false).'
          break
        }
        const researched = out.json.tick?.researched ?? 0
        found += researched
        dailyTarget = out.json.dailyTarget ?? 0
        targetReached = dailyTarget > 0 && (out.json.leadsToday ?? 0) >= dailyTarget
        if (targetReached || researched === 0) break
        await refreshAll()
      }

      // 3. Contact the leads that were just found.
      if (found > 0 && !fatal) {
        await refreshAll()
        await contactEveryone('Step 3 of 3: unlocking and contacting the new leads')
      }

      // LinkedIn requests: if the Chrome extension is listening on this page it starts
      // them now; otherwise it picks them up from the queue on its own within 2 minutes.
      let linkedinStarted = false
      if (total.linkedinItems.length > 0) {
        const handoff = await triggerExtensionAutopilot(total.linkedinItems, null, { openTab: false })
        if (handoff.extensionStarted) {
          linkedinStarted = true
          const batch: AutopilotBatchState = {
            queuedItems: total.linkedinItems,
            meetingUrl: `${window.location.origin}/meet`,
            extensionStarted: true,
            tabLaunchedDirectly: false,
            extensionError: null,
            startedAt: Date.now(),
          }
          saveAutopilotBatchToSession(batch)
          setAutopilotBatch(batch)
        }
      }

      if (fatal) setError(fatal)
      if (total.emailNeedsSetup) setEmailSetupBanner(true)
      void track('Agent Run Finished', {
        leads_found: found,
        emails_sent: total.emailsSent,
        whatsapp_queued: total.whatsappQueued,
        linkedin_queued: total.linkedinQueued,
        stopped_by_user: stopRequested.current,
        had_error: Boolean(fatal) || cutOff > 0,
      })
      setRunReport({
        ...total,
        found,
        linkedinStarted,
        cutOff,
        stopped: stopRequested.current,
        targetReached,
        dailyTarget,
      })
    } catch {
      setError('Network error while running the agent. Nothing is lost: click Run Agent again to continue.')
    } finally {
      stopRequested.current = false
      setBusyAction(null)
      setRunProgress(null)
      await refreshAll()
    }
  }

  // PAYMENTS OFF: Stripe payment links
  // async function handleCreateDealPaymentLink(run: AgentRunSummary) {
  //   setBusyAction(`deallink_${run.id}`)
  //   setError(null)
  //   setActionMsg(null)
  //   try {
  //     const res = await fetch('/api/stripe/deal-link', {
  //       method: 'POST',
  //       headers: { 'Content-Type': 'application/json' },
  //       body: JSON.stringify({
  //         runId: run.id,
  //         amountCents: 250000,
  //         currency: 'usd',
  //         createQuote: true,
  //       }),
  //     })
  //     const json = await res.json().catch(() => ({}))
  //     if (!res.ok || !json.url) {
  //       const msg = json.error || 'Could not generate Stripe Payment Link'
  //       setError(msg)
  //       toast({ title: 'Payment Link failed', description: msg, variant: 'error' })
  //       return
  //     }
  //     navigator.clipboard?.writeText(json.url).catch(() => {})
  //     const msg = `Copied Stripe Payment Link (${json.url})${json.quoteId ? ` + finalized Quote ${json.quoteId}` : ''}! CRM Deal auto-marks Closed Won when paid.`
  //     setActionMsg(msg)
  //     toast({
  //       title: 'Stripe Payment Link Copied!',
  //       description: 'Link + Quote copied to clipboard. Deal auto-marks Closed Won on payment.',
  //       variant: 'success',
  //     })
  //     await refreshAll()
  //   } catch {
  //     setError('Network error generating Stripe Payment Link')
  //     toast({ title: 'Network error generating Stripe Payment Link', variant: 'error' })
  //   } finally {
  //     setBusyAction(null)
  //   }
  // }

  async function handleSendWhatsApp(run: AgentRunSummary) {
    setBusyAction(`wa_${run.id}`)
    setError(null)
    try {
      const res = await fetch('/api/booked/blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_whatsapp', runId: run.id }),
      })
      const json = await res.json()
      if (!res.ok) {
        const errMsg = json.error || 'Could not initiate WhatsApp message'
        setError(errMsg)
        toast({ title: 'WhatsApp error', description: errMsg, variant: 'error' })
        return
      }
      if (json.sent) {
        const msg = `Sent personalized WhatsApp message to ${run.lead.firstName}!`
        setActionMsg(msg)
        toast({ title: 'WhatsApp Sent', description: msg, variant: 'success' })
        await refreshAll()
        return
      }
      setWaModal({
        runId: run.id,
        leadName: json.leadName || `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim(),
        company: json.company ?? run.lead.company,
        phone: json.phone || run.lead.phone || '',
        message: json.draftMessage || '',
      })
    } catch {
      setError('Network error preparing WhatsApp message')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleLaunchWaMeModal() {
    if (!waModal) return
    const digits = waModal.phone.replace(/\D/g, '')
    if (digits.length < 7) {
      toast({
        title: 'Phone number required',
        description: 'Enter the prospect WhatsApp number including country code (e.g. 919876543210 or 14155552671).',
        variant: 'error',
      })
      return
    }
    setBusyAction(`wa_modal_${waModal.runId}`)
    try {
      const mediaSuffix = waModalMedia
        ? `\n\n${waModalMedia.mediaType === 'ptt' ? '🎙️ Voice Note' : '📄 Attachment'} (${waModalMedia.mediaFilename}): ${waModalMedia.mediaUrl}`
        : ''
      const fullText = `${waModal.message}${mediaSuffix}`.trim()
      const waMeUrl = `https://wa.me/${digits}?text=${encodeURIComponent(fullText)}`
      window.open(waMeUrl, '_blank', 'noopener,noreferrer')
      const res = await fetch('/api/booked/blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_whatsapp_sent',
          runId: waModal.runId,
          phone: digits,
          message: waModal.message,
          mediaUrl: waModalMedia?.mediaUrl ?? null,
          mediaType: waModalMedia?.mediaType ?? null,
          mediaFilename: waModalMedia?.mediaFilename ?? null,
        }),
      })
      if (res.ok) {
        const msg = `Opened WhatsApp chat for ${waModal.leadName} & synced to Unified Inbox!`
        setActionMsg(msg)
        toast({ title: 'WhatsApp Launched', description: msg, variant: 'success' })
        setWaModal(null)
        setWaModalMedia(null)
        await refreshAll()
      }
    } finally {
      setBusyAction(null)
    }
  }

  async function handleSimulateWhatsAppReply(run: AgentRunSummary) {
    setBusyAction(`wa_sim_${run.id}`)
    setError(null)
    try {
      const res = await fetch('/api/booked/simulate-whatsapp-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId: run.id,
          replyText: `Hi! Yes, very interested in exploring this for ${run.lead.company || 'our team'} — send over your calendar link for Tuesday!`,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        const errMsg = json.error || 'Could not process WhatsApp reply'
        setError(errMsg)
        toast({ title: 'WhatsApp reply error', description: errMsg, variant: 'error' })
        return
      }
      const metered = json.meteredOutcome
        ? ' · counted as a positive reply'
        // PAYMENTS OFF
        // ? ` · $${((json.meteredOutcome.amountCents ?? 200) / 100).toFixed(2)} positive_reply metered via Stripe!`
        : ''
      const msg = `Classified inbound WhatsApp from ${run.lead.firstName} as "${json.classification}"${metered}`
      setActionMsg(msg)
      toast({
        title: 'Autonomous WhatsApp Reply Loop Executed!',
        description: msg,
        variant: 'success',
      })
      await refreshAll()
    } finally {
      setBusyAction(null)
    }
  }

  async function handleUnlockContact(run: AgentRunSummary) {
    setBusyAction(`unlock_${run.id}`)
    setError(null)
    try {
      const res = await fetch(`/api/booked/runs/${run.id}/unlock-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const json = await res.json()
      if (!res.ok) {
        const errMsg = json.error || 'Could not unlock contact PII'
        setError(errMsg)
        toast({ title: 'Unlock failed', description: errMsg, variant: 'error' })
        return
      }
      const fullName = `${json.lead?.firstName ?? ''} ${json.lead?.lastName ?? ''}`.trim()
      const emailStr = json.lead?.email ? ` (${json.lead.email})` : ''
      // PAYMENTS OFF
      // const priceUsd = ((json.chargedCents ?? 150) / 100).toFixed(2)
      const msg = json.alreadyUnlocked
        ? `Contact already unlocked: ${fullName}${emailStr}`
        : `Unlocked ${fullName}${emailStr}`
        // PAYMENTS OFF
        // : `Unlocked Contact Escrow for ${fullName}${emailStr} — $${priceUsd} metered via Stripe Billing!`
      setActionMsg(msg)
      toast({ title: 'Contact Unlocked', description: msg, variant: 'success' })
      await refreshAll()
    } catch {
      setError('Network error unlocking contact PII')
      toast({ title: 'Network error unlocking contact PII', variant: 'error' })
    } finally {
      setBusyAction(null)
    }
  }

  // PAYMENTS OFF: refunds
  // async function handleDisputeOutcome(outcomeId: string) {
  //   setBusyAction(`refund_${outcomeId}`)
  //   setError(null)
  //   try {
  //     const res = await fetch('/api/billing/refund', {
  //       method: 'POST',
  //       headers: { 'Content-Type': 'application/json' },
  //       body: JSON.stringify({ outcomeId, reason: 'Customer dispute via Booked Ledger' }),
  //     })
  //     const json = await res.json()
  //     if (!res.ok) {
  //       const msg = json.error || 'Could not process refund dispute'
  //       setError(msg)
  //       toast({ title: 'Dispute failed', description: msg, variant: 'error' })
  //       return
  //     }
  //     const msg = `Refunded $${((json.refundCents ?? 0) / 100).toFixed(2)} back to your credit balance.`
  //     setActionMsg(msg)
  //     toast({ title: 'Outcome Refunded', description: msg, variant: 'success' })
  //     await refreshAll()
  //   } catch {
  //     setError('Network error submitting dispute')
  //     toast({ title: 'Network error submitting dispute', variant: 'error' })
  //   } finally {
  //     setBusyAction(null)
  //   }
  // }

  async function handleNoShowDispute(runId: string) {
    setBusyAction(`noshow_${runId}`)
    setError(null)
    try {
      const res = await fetch(`/api/booked/runs/${runId}/dispute-noshow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Prospect no-show reported from Outcomes ledger' }),
      })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error || 'Could not dispute no-show'
        setError(msg)
        toast({ title: 'Could not mark no-show', description: msg, variant: 'error' })
        return
      }
      setActionMsg('Booking closed as no-show.')
      toast({ title: 'Booking closed as no-show', variant: 'success' })
      await refreshAll()
    } catch {
      setError('Network error marking no-show')
      toast({ title: 'Network error marking no-show', variant: 'error' })
    } finally {
      setBusyAction(null)
    }
  }

  function openQuickEmailModal(
    drafts: PreparedEmailDraft[],
    specificRunIds?: string[],
    fallbackNote?: string | null,
  ) {
    if (drafts.length === 0) return
    setQuickEmailDrafts(drafts)
    setQuickEmailIndex(0)
    setEditSubject(drafts[0].subject)
    setEditBody(drafts[0].body)
    setQuickEmailTab('gmail')
    setPendingEmailRunIds(specificRunIds)
    setSmtpFallbackReason(fallbackNote ?? null)
    setCopiedQuickEmail(false)
  }

  function stepToQuickDraft(nextIdx: number, list = quickEmailDrafts) {
    if (nextIdx >= list.length) {
      setQuickEmailDrafts([])
      setSmtpFallbackReason(null)
      return
    }
    setQuickEmailIndex(nextIdx)
    setEditSubject(list[nextIdx].subject)
    setEditBody(list[nextIdx].body)
    setCopiedQuickEmail(false)
  }

  async function handleQuickComposeSend(mode: 'gmail' | 'mailto') {
    const current = quickEmailDrafts[quickEmailIndex]
    if (!current) return

    const url =
      mode === 'gmail'
        ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(current.to)}&su=${encodeURIComponent(editSubject)}&body=${encodeURIComponent(editBody)}`
        : `mailto:${encodeURIComponent(current.to)}?subject=${encodeURIComponent(editSubject)}&body=${encodeURIComponent(editBody)}`

    // Open Gmail Web synchronously inside click gesture so popup blocker never blocks it
    if (mode === 'gmail') {
      window.open(url, '_blank', 'noopener,noreferrer')
    } else {
      window.location.href = url
    }

    fetch('/api/booked/blast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_manual_sent',
        runId: current.runId,
        subject: editSubject,
        body: editBody,
      }),
    })
      .then(() => refreshAll())
      .catch(() => {})

    toast({
      title: mode === 'gmail' ? `Opened Gmail for ${current.leadName}!` : `Opened Mail App for ${current.leadName}!`,
      description: 'Pre-filled with your personalized email + meeting link and synced to Inbox.',
      variant: 'success',
    })

    stepToQuickDraft(quickEmailIndex + 1)
  }

  async function handleDirectBlast(channels: 'email' | 'linkedin', specificRunIds?: string[]) {
    const actionKey = specificRunIds ? `blast_${specificRunIds[0]}_${channels}` : `blast_${channels}`
    setBusyAction(actionKey)
    setError(null)
    setActionMsg(null)
    setEmailSetupBanner(false)

    try {
      const targetRuns = specificRunIds
        ? runs.filter((r) => specificRunIds.includes(r.id))
        : runs
      // Never send a request to leads whose run is closed, replied or already in the meeting stage.
      const linkedinTargets = targetRuns
        .filter((r) => r.status !== 'completed' && !NO_DM_STEPS.has(r.currentStep))
        .filter((r) => Boolean(r.lead.linkedinUrl && r.lead.linkedinUrl.includes('linkedin.com')))
        .map((r) => r.lead.id)

      // LinkedIn connection request (not a DM): started inside the click so its tab can open.
      let liLaunchedCount = 0
      if (channels === 'linkedin' && linkedinTargets.length > 0) {
        const batch = await startOneClickLinkedInAutopilot({
          leadIds: Array.from(new Set(linkedinTargets)),
          actionType: 'connection_request',
          messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
        })
        setAutopilotBatch(batch)
        liLaunchedCount = batch.queuedItems.length
      }

      // Send Emails directly via connected mailbox (or open 1-Click Gmail / Connect modal if not configured)
      let emailsSent = 0
      let emailsRemaining = 0
      if (channels === 'email') {
        const res = await fetch('/api/booked/blast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channels: 'email',
            ...(specificRunIds ? { runIds: specificRunIds } : {}),
          }),
        })
        const json = await res.json().catch(() => ({}))
        if (!res.ok) {
          throw new Error(json.error || 'Could not send emails')
        }
        emailsSent = json.emailsSent ?? 0
        emailsRemaining = json.remaining ?? 0
        const drafts: PreparedEmailDraft[] = Array.isArray(json.preparedDrafts) ? json.preparedDrafts : []

        if (json.emailNeedsSetup) {
          setEmailSetupBanner(true)
          if (drafts.length > 0) {
            openQuickEmailModal(drafts, specificRunIds, null)
          } else {
            toast({
              title: 'Connect your email mailbox first',
              description: 'Open Settings -> Email Accounts to connect Gmail or SMTP in 30 seconds.',
              variant: 'info',
            })
          }
        } else if (emailsSent === 0 && json.emailErrors?.length > 0) {
          setError(json.emailErrors[0])
          if (drafts.length > 0) {
            openQuickEmailModal(drafts, specificRunIds, json.emailErrors[0])
          } else {
            toast({ title: 'Could not send email', description: json.emailErrors[0], variant: 'error' })
          }
        } else if (emailsSent === 0 && json.alreadyContacted > 0) {
          const msg = `All ${json.alreadyContacted} lead${json.alreadyContacted === 1 ? ' was' : 's were'} already emailed — follow-ups go out automatically.`
          setActionMsg(msg)
          toast({ title: 'Already Emailed', description: msg, variant: 'info' })
        }
      } else if (channels === 'linkedin') {
        fetch('/api/booked/blast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channels: 'linkedin',
            ...(specificRunIds ? { runIds: specificRunIds } : {}),
          }),
        }).catch(() => {})
      }

      const parts: string[] = []
      if (emailsSent > 0) parts.push(`Sent ${emailsSent} personalized email${emailsSent === 1 ? '' : 's'}`)
      if (liLaunchedCount > 0) {
        parts.push(`Started ${plural(liLaunchedCount, 'LinkedIn connection request')}`)
      }
      if (parts.length > 0) {
        const more = emailsRemaining > 0
          ? ` ${emailsRemaining} email${emailsRemaining === 1 ? '' : 's'} still queued — click Send again to continue.`
          : ''
        const fullMsg = `✅ ${parts.join(' + ')}! Replies sync automatically to Unified Inbox.${more}`
        setActionMsg(fullMsg)
        toast({
          title: parts.join(' + '),
          description: 'Replies sync automatically to Unified Inbox.',
          variant: 'success',
        })
      } else if (emailsRemaining > 0) {
        const msg = `${emailsRemaining} email${emailsRemaining === 1 ? '' : 's'} are being sent by another process — refresh in a minute.`
        setActionMsg(msg)
        toast({ title: 'Sending in progress', description: msg, variant: 'info' })
      }

      await refreshAll()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send outreach'
      setError(msg)
      toast({ title: 'Outreach action failed', description: msg, variant: 'error' })
    } finally {
      setBusyAction(null)
    }
  }

  const showWizard = editingWizard || (!loading && dash && !dash.agent)
  // PAYMENTS OFF
  // const unlockPrice = ((runs[0]?.unlockPriceCents ?? 150) / 100).toFixed(2)

  return (
    <AppShell>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                <Bot className="w-6 h-6 text-blue-600" />
                Automate Agent
              </h1>
              {dash?.agent && <StatusBadge status={dash.agent.status} />}
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Finds leads for you and contacts them by email, WhatsApp and LinkedIn, then books the meeting.
            </p>
            {dash?.agent && (
              <p className="text-xs text-gray-400 flex flex-wrap items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Last ran {formatRelativeAge(dash.heartbeat.lastTickAt)}
                {dash.heartbeat.stale && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                    Heartbeat overdue (&gt;20m)
                  </span>
                )}
                <span aria-hidden="true">·</span>
                {/* Background work (replies, follow-ups, new leads every 15 min). Run Agent works either way. */}
                {dash.agent.status === 'running' ? (
                  <>
                    Also runs by itself every 15 min
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAgentCommand('pause')}
                      className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      Turn off
                    </button>
                  </>
                ) : (
                  <>
                    Automatic runs are off
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void runAgentCommand('resume')}
                      className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50"
                    >
                      Turn on
                    </button>
                  </>
                )}
              </p>
            )}
          </div>

          {dash?.agent && !showWizard && (
            <div className="flex flex-wrap items-center gap-2">
              {busyAction === 'run_now' ? (
                <button
                  type="button"
                  onClick={() => {
                    stopRequested.current = true
                    setRunProgress('Stopping after the current step… everything done so far is saved.')
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-900/30 dark:text-rose-300 dark:border-rose-800/50"
                >
                  <Square className="w-4 h-4" /> Stop
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleRunNow()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  <Play className="w-4 h-4" /> Run Agent
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingWizard(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:bg-gray-50"
              >
                <Settings2 className="w-4 h-4" /> Configure
              </button>
            </div>
          )}
        </div>

        {dash?.killed && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-4 text-sm text-amber-800 dark:text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>Global kill switch active (`BOOKED_ENABLED=false`). Background agent runs are paused.</span>
          </div>
        )}

        {/* PAYMENTS OFF: the old "no credits" message is hidden */}
        {dash?.agent?.pausedReason && dash.agent.status !== 'running' && dash.agent.status !== 'out_of_credits' && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3 flex-wrap">
            <span>
              <strong>Agent paused:</strong> {dash.agent.pausedReason}
            </span>
            {/* PAYMENTS OFF: link to billing
            <Link href="/billing" className="text-blue-700 dark:text-blue-300 font-medium underline">
              Check Billing & Credits
            </Link>
            */}
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {runProgress && (
          <div className="rounded-lg bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800/50 px-4 py-3 text-sm font-medium text-blue-800 dark:text-blue-300 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
            {runProgress} Keep this page open.
          </div>
        )}

        {runReport && (
          <div className="rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 p-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Run finished</h2>
              <button
                type="button"
                onClick={() => setRunReport(null)}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
                aria-label="Close run summary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ul className="space-y-1.5 text-sm text-gray-700 dark:text-gray-300">
              {runReport.stopped && (
                <ReportLine tone="info">
                  Stopped by you. Everything done so far is saved: click Run Agent to continue from here.
                </ReportLine>
              )}
              <ReportLine tone={runReport.found > 0 ? 'ok' : 'info'}>
                {runReport.found > 0
                  ? `${plural(runReport.found, 'new lead')} found.`
                  : runReport.targetReached
                    ? `Today’s goal of ${plural(runReport.dailyTarget, 'new lead')} is already reached, so no new search was needed. More leads come tomorrow.`
                    : 'No new leads found this time. The leads you already had were handled below.'}
              </ReportLine>
              {runReport.cutOff > 0 && (
                <ReportLine tone="warn">
                  One step took longer than the server allows and was cut short. Nothing was lost: click Run Agent
                  again and it continues where it stopped.
                </ReportLine>
              )}
              {runReport.unlocked > 0 && (
                <ReportLine tone="ok">
                  {plural(runReport.unlocked, 'lead')} unlocked.
                  {/* PAYMENTS OFF: · ${(runReport.unlockedCents / 100).toFixed(2)} charged from your credits. */}
                </ReportLine>
              )}
              {/* PAYMENTS OFF: no credits message
              {runReport.lockedNoCredits > 0 && (
                <ReportLine tone="warn">
                  Not enough credits to unlock {plural(runReport.lockedNoCredits, 'lead')}, so they were not
                  contacted.{' '}
                  <Link href="/billing" className="text-blue-600 dark:text-blue-400 font-medium underline">
                    Top up credits
                  </Link>
                </ReportLine>
              )}
              */}
              {runReport.emailsSent > 0 && (
                <ReportLine tone="ok">{plural(runReport.emailsSent, 'email')} sent.</ReportLine>
              )}
              {runReport.emailNeedsSetup && (
                <ReportLine tone="warn">
                  Emails were not sent because no email account is connected.{' '}
                  <Link href="/settings#email-accounts" className="text-blue-600 dark:text-blue-400 font-medium underline">
                    Connect email
                  </Link>
                </ReportLine>
              )}
              {runReport.emailErrors.length > 0 && (
                <ReportLine tone="warn">Some emails failed: {runReport.emailErrors[0]}</ReportLine>
              )}
              {runReport.emailsLeft > 0 && !runReport.emailNeedsSetup && runReport.emailErrors.length === 0 && (
                <ReportLine tone="info">
                  {plural(runReport.emailsLeft, 'email')} still to send. Click Run Agent again to send them.
                </ReportLine>
              )}
              {runReport.whatsappQueued > 0 && (
                <ReportLine tone="ok">
                  {plural(runReport.whatsappQueued, 'WhatsApp message')} queued. They go out one by one, 20–45
                  seconds apart, so your number stays safe.
                </ReportLine>
              )}
              {runReport.whatsappNotConnected > 0 && (
                <ReportLine tone="warn">
                  {plural(runReport.whatsappNotConnected, 'lead')} {runReport.whatsappNotConnected === 1 ? 'has' : 'have'} a
                  WhatsApp number, but your WhatsApp is not connected.{' '}
                  <Link href="/whatsapp" className="text-blue-600 dark:text-blue-400 font-medium underline">
                    Connect WhatsApp
                  </Link>
                </ReportLine>
              )}
              {runReport.whatsappError && <ReportLine tone="warn">WhatsApp: {runReport.whatsappError}</ReportLine>}
              {runReport.linkedinQueued > 0 && (
                <ReportLine tone="ok">
                  {plural(runReport.linkedinQueued, 'LinkedIn connection request')} queued.{' '}
                  {runReport.linkedinStarted ? (
                    'Your Chrome extension is sending them now.'
                  ) : (
                    <>
                      The OutReachAI Chrome extension sends them within 2 minutes while Chrome is open.{' '}
                      <a
                        href={CHROME_STORE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-600 dark:text-blue-400 font-medium underline"
                      >
                        Get the extension
                      </a>
                    </>
                  )}
                </ReportLine>
              )}
              {runReport.unlocked === 0 &&
                runReport.lockedNoCredits === 0 &&
                runReport.emailsSent === 0 &&
                runReport.emailsLeft === 0 &&
                runReport.whatsappQueued === 0 &&
                runReport.whatsappNotConnected === 0 &&
                runReport.linkedinQueued === 0 &&
                !runReport.emailNeedsSetup &&
                runReport.emailErrors.length === 0 && (
                  <ReportLine tone="info">Everyone found so far has already been contacted.</ReportLine>
                )}
            </ul>
          </div>
        )}

        {actionMsg && (
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-4 py-3 text-sm font-medium text-emerald-800 dark:text-emerald-200">
            {actionMsg}
          </div>
        )}

        {emailSetupBanner && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
            <span>
              <strong>Connect your email mailbox once</strong> to send direct emails from your own Gmail / Outlook / domain!
            </span>
            <Link
              href="/settings#email-accounts"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
            >
              <Mail className="w-3.5 h-3.5" />
              Connect Email (30 sec) →
            </Link>
          </div>
        )}

        <LinkedInAutopilotBanner
          batch={autopilotBatch}
          onBatchChange={setAutopilotBatch}
          onComplete={() => refreshAll()}
        />

        {loading && !dash ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
          </div>
        ) : showWizard && dash ? (
          <BookedWizard
            initialAgent={dash.agent}
            emailAccounts={dash.emailAccounts}
            meetingPages={dash.meetingPages}
            // balanceCents={dash.balanceCents} // PAYMENTS OFF
            onSaved={async () => {
              setEditingWizard(false)
              await refreshAll()
            }}
            onCancel={dash.agent ? () => setEditingWizard(false) : undefined}
          />
        ) : dash && dash.agent ? (
          <>
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* PAYMENTS OFF: wallet balance card
              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>Credit Balance</span>
                  <CreditCard className="w-4 h-4 text-blue-600" />
                </div>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  ${(dash.balanceCents / 100).toFixed(2)}
                </p>
                <div className="flex items-center justify-between text-xs">
                  <Link href="/billing" className="text-blue-600 font-medium hover:underline">
                    Top up credits →
                  </Link>
                  <Link href="/outreach-queue" className="text-gray-500 hover:underline">
                    Queue ({dash.pendingDraftsCount})
                  </Link>
                </div>
              </div>
              */}
              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500">Drafts to Approve</span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">{dash.pendingDraftsCount}</p>
                <Link href="/outreach-queue" className="text-xs text-blue-600 dark:text-blue-400 font-medium hover:underline">
                  Open queue
                </Link>
              </div>

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500">Leads Researched</span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.lead_researched ?? dash.agent.leadsResearched}
                </p>
                <p className="text-xs text-gray-500">
                  {/* PAYMENTS OFF: Spend: ${(dash.spendByType.lead_researched / 100).toFixed(2)} · */}
                  ICP &ge; {dash.agent.minScore}
                </p>
              </div>

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500 flex items-center gap-1">
                  Positive Replies <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                </span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.positive_reply ?? dash.agent.repliesReceived}
                </p>
                {/* PAYMENTS OFF: spend
                <p className="text-xs text-gray-500">
                  Spend: ${(dash.spendByType.positive_reply / 100).toFixed(2)}
                </p>
                */}
              </div>

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500 flex items-center gap-1">
                  Verified Meetings <CalendarCheck className="w-3.5 h-3.5 text-emerald-600" />
                </span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.meeting_verified ?? dash.agent.meetingsBooked}
                </p>
                {/* PAYMENTS OFF: spend
                <p className="text-xs text-gray-500">
                  Spend: ${(dash.spendByType.meeting_verified / 100).toFixed(2)}
                </p>
                */}
              </div>
            </div>

            {/* What Run Now does, and which accounts it uses */}
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-3">
              <p className="text-sm text-gray-700 dark:text-gray-300">
                <strong className="text-gray-900 dark:text-gray-100">Run Agent</strong> finds new leads and contacts them by email, by WhatsApp when we found their
                number, and with a LinkedIn connection request.
              </p>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-gray-600 dark:text-gray-400">
                {dash.emailAccounts.length > 0 ? (
                  <label className="flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Emails from</span>
                    <select
                      aria-label="Sending mailbox"
                      value={senderId}
                      disabled={busyAction !== null}
                      onChange={(e) => void changeSender(e.target.value)}
                      className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1 text-xs text-gray-800 dark:text-gray-200"
                    >
                      {dash.emailAccounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.email}
                          {a.provider === 'resend' ? ' (1-Click relay)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-gray-400" />
                    <span>
                      No email account yet ·{' '}
                      <Link href="/settings#email-accounts" className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
                        Connect email
                      </Link>
                    </span>
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <MessageCircle className="w-3.5 h-3.5 text-[#128C7E]" />
                  <span>
                    {waConnected === null ? (
                      'WhatsApp: checking…'
                    ) : waConnected ? (
                      'WhatsApp connected'
                    ) : (
                      <>
                        WhatsApp not connected ·{' '}
                        <Link href="/whatsapp" className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
                          Connect
                        </Link>
                      </>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    LinkedIn requests are sent by the{' '}
                    <a
                      href={CHROME_STORE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                    >
                      Chrome extension
                    </a>
                  </span>
                </span>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setActiveTab('runs')}
                className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
                  activeTab === 'runs'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                Runs ({runs.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('outcomes')}
                className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${
                  activeTab === 'outcomes'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                Outcomes ({dash.outcomes.length})
              </button>
            </div>

            {activeTab === 'runs' ? (
              <div className="space-y-4">
              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden">
                <div className="p-3 sm:p-4 border-b border-gray-100 dark:border-gray-800 flex flex-wrap items-center gap-3">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                    <input
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                      placeholder="Filter runs by lead name, company, or email..."
                      className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm text-gray-900 dark:text-gray-100"
                    />
                  </div>
                  <select
                    value={stepFilter}
                    onChange={(e) => setStepFilter(e.target.value)}
                    className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-1.5 text-sm text-gray-800 dark:text-gray-200"
                  >
                    <option value="all">All Steps</option>
                    {FUNNEL_LABELS.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                {runs.length === 0 ? (
                  <div className="p-8 text-center text-sm text-gray-500">
                    No leads in this view yet. Click <strong>Run Agent</strong> above or check your ICP configuration.
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100 dark:divide-gray-800">
                    {runs.map((r) => (
                      <div
                        key={r.id}
                        className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-gray-50/70 dark:hover:bg-gray-800/30"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                              {r.lead.firstName} {r.lead.lastName ?? ''}
                              {r.lead.company ? (
                                <span className="font-normal text-gray-500"> · {r.lead.company}</span>
                              ) : null}
                            </p>
                            {r.contactEscrowed ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800"
                                title="Anti-leakage Contact Escrow: PII is masked until prospect replies positively, books a verified meeting, or is unlocked via Stripe Billing."
                              >
                                <Lock className="w-2.5 h-2.5" />
                                PII Escrowed
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800">
                                <ShieldCheck className="w-2.5 h-2.5" />
                                Contact Unlocked
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-500 truncate">
                            {[r.lead.email || 'No email', r.lead.phone, `Match ${r.lead.score}/100`]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {(r.channels?.email || r.channels?.whatsapp || r.channels?.linkedin) && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {r.channels?.email && <ChannelChip label="Email" state="sent" />}
                              {r.channels?.whatsapp && <ChannelChip label="WhatsApp" state={r.channels.whatsapp} />}
                              {r.channels?.linkedin && (
                                <ChannelChip label="LinkedIn request" state={r.channels.linkedin} />
                              )}
                            </div>
                          )}
                          {r.error && (
                            <p className="text-xs text-blue-600 dark:text-blue-400 truncate max-w-md">
                              {formatFriendlyRunError(r.error)}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                          {r.contactEscrowed && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleUnlockContact(r)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white shadow-2xs disabled:opacity-50 transition-colors cursor-pointer"
                              title="Unlock raw email, surname, company & LinkedIn URL immediately via Stripe Billing Meter"
                            >
                              {busyAction === `unlock_${r.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Unlock className="w-3 h-3" />
                              )}
                              Unlock (${((r.unlockPriceCents ?? 150) / 100).toFixed(2)})
                            </button>
                          )}
                          {!r.contactEscrowed &&
                            r.lead.email &&
                            !r.channels?.email &&
                            UNSENT_EMAIL_STEPS.has(r.currentStep) && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleDirectBlast('email', [r.id])}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 disabled:opacity-50 transition-colors"
                              title={`Send email to ${r.lead.email}`}
                            >
                              {busyAction === `blast_${r.id}_email` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Mail className="w-3 h-3" />
                              )}
                              Email
                            </button>
                          )}
                          {!r.contactEscrowed && Boolean(r.lead.phone) && r.currentStep !== 'meeting_verified' && (
                            <>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void handleSendWhatsApp(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#25D366]/15 hover:bg-[#25D366]/25 text-[#128C7E] dark:text-[#25D366] border border-[#25D366]/40 disabled:opacity-50 transition-colors cursor-pointer"
                                title="Send personalized WhatsApp message (via connected WhatsApp phone or 1-click WhatsApp Web)"
                              >
                                {busyAction === `wa_${r.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <MessageCircle className="w-3 h-3" />
                                )}
                                WhatsApp
                              </button>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void handleSimulateWhatsAppReply(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 disabled:opacity-50 transition-colors cursor-pointer"
                                title="Simulate inbound prospect WhatsApp reply → AI classification → booking link reply"
                              >
                                {busyAction === `wa_sim_${r.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                WA Reply
                              </button>
                            </>
                          )}
                          {r.lead.linkedinUrl &&
                            !NO_DM_STEPS.has(r.currentStep) &&
                            (!r.channels?.linkedin || r.channels.linkedin === 'failed') && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleDirectBlast('linkedin', [r.id])}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800 disabled:opacity-50 transition-colors"
                              title="Send a LinkedIn connection request"
                            >
                              {busyAction === `blast_${r.id}_linkedin` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <UserPlus className="w-3 h-3" />
                              )}
                              Connect
                            </button>
                          )}
                          {/* PAYMENTS OFF: Stripe payment link button
                          <button
                            type="button"
                            disabled={busyAction !== null}
                            onClick={() => void handleCreateDealPaymentLink(r)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800 disabled:opacity-50 transition-colors"
                            title="Generate a Stripe Payment Link + finalized Quote that auto-closes the CRM Deal when paid"
                          >
                            {busyAction === `deallink_${r.id}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <CreditCard className="w-3 h-3" />
                            )}
                            Payment Link
                          </button>
                          */}
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                            {STEP_LABEL[r.currentStep] ?? r.currentStep.replace(/_/g, ' ')}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedRunId(r.id)}
                            className="px-3 py-1 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200"
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              </div>
            ) : (
              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
                {dash.outcomes.length === 0 ? (
                  <div className="p-8 text-center text-sm text-gray-500">
                    Nothing here yet. Leads found, positive replies and verified meetings will show up here.
                  </div>
                ) : (
                  dash.outcomes.map((o) => {
                    const leadLabel = o.agentRun?.lead
                      ? `${o.agentRun.lead.firstName} ${o.agentRun.lead.lastName ?? ''} (${o.agentRun.lead.company || o.agentRun.lead.email || ''})`
                      : o.agentRunId
                    return (
                      <div key={o.id} className="p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                            {o.type.replace(/_/g, ' ')}
                            {/* PAYMENTS OFF: — ${(o.amountCents / 100).toFixed(2)} */}
                          </p>
                          <p className="text-xs text-gray-500 truncate">
                            {leadLabel} · {new Date(o.createdAt).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                              o.status === 'refunded'
                                ? 'bg-gray-100 text-gray-600'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            }`}
                          >
                            {/* PAYMENTS OFF: {o.status} */}
                            {o.status === 'refunded' ? 'reversed' : 'done'}
                          </span>
                          {/* PAYMENTS OFF: refund button
                          {o.status === 'charged' && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => handleDisputeOutcome(o.id)}
                              className="px-2.5 py-1 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 hover:bg-gray-50 text-gray-700 dark:text-gray-300 disabled:opacity-50"
                            >
                              Dispute / Refund
                            </button>
                          )}
                          */}
                          {o.agentRun?.bookingId && !o.agentRun.meetingVerified && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => handleNoShowDispute(o.agentRun!.id)}
                              className="px-2.5 py-1 rounded-lg text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 disabled:opacity-50"
                            >
                              Report No-Show
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            )}
          </>
        ) : null}

        {selectedRunId && (
          <BookedRunDrawer
            runId={selectedRunId}
            onClose={() => setSelectedRunId(null)}
            onChanged={refreshAll}
          />
        )}

        {/* Centered Quick-Send & Connect Email Modal (always visible regardless of scroll position!) */}
        {quickEmailDrafts.length > 0 && quickEmailDrafts[quickEmailIndex] && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-2xl w-full max-w-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Mail className="w-4 h-4 text-emerald-600" />
                    Send Personalized Email ({quickEmailIndex + 1} of {quickEmailDrafts.length})
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Send immediately via your logged-in Gmail in 1 click, or connect your mailbox once for automatic background sending.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickEmailDrafts([])}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
                  aria-label="Close email modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Mode Switcher Tabs */}
              <div className="px-5 pt-3 flex items-center gap-2 border-b border-gray-100 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setQuickEmailTab('gmail')}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px transition-colors ${
                    quickEmailTab === 'gmail'
                      ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  🚀 1-Click Send via Gmail (No Setup)
                </button>
                <button
                  type="button"
                  onClick={() => setQuickEmailTab('connect')}
                  className={`px-3 py-2 text-xs font-semibold border-b-2 -mb-px transition-colors ${
                    quickEmailTab === 'connect'
                      ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-gray-500 hover:text-gray-800'
                  }`}
                >
                  ⚡ Connect Mailbox for Auto-Send
                </button>
              </div>

              {quickEmailTab === 'gmail' ? (
                <div className="p-5 space-y-3.5">
                  {smtpFallbackReason && (
                    <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                      Background SMTP note: {smtpFallbackReason}. You can send right now via Gmail below!
                    </div>
                  )}

                  <div className="rounded-xl bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-gray-500">To: </span>
                      <strong className="text-gray-900 dark:text-white">
                        {quickEmailDrafts[quickEmailIndex].leadName}
                      </strong>{' '}
                      <span className="text-gray-500">
                        &lt;{quickEmailDrafts[quickEmailIndex].to}&gt;
                      </span>
                    </div>
                    {quickEmailDrafts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => stepToQuickDraft(quickEmailIndex + 1)}
                        className="text-blue-600 font-semibold hover:underline"
                      >
                        Skip →
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={editSubject}
                      onChange={(e) => setEditSubject(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs sm:text-sm text-gray-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                      Personalized Message (Includes Booking Link)
                    </label>
                    <textarea
                      rows={6}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs sm:text-sm text-gray-900 dark:text-white leading-relaxed"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleQuickComposeSend('gmail')}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors"
                      >
                        <ExternalLink className="w-4 h-4" />
                        Open in Gmail &amp; Send Now ↗
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleQuickComposeSend('mailto')}
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 hover:bg-gray-50 transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Mail App
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(`Subject: ${editSubject}\n\n${editBody}`)
                          .catch(() => {})
                        setCopiedQuickEmail(true)
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                    >
                      {copiedQuickEmail ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-5">
                  <ConnectEmailForm
                    onConnected={async (acc) => {
                      toast({
                        title: `Connected ${acc.email}!`,
                        description: 'Sending your queued email(s) automatically now…',
                        variant: 'success',
                      })
                      const targetIds = pendingEmailRunIds
                      setQuickEmailDrafts([])
                      await refreshAll()
                      await handleDirectBlast('email', targetIds)
                    }}
                    onCancel={() => setQuickEmailTab('gmail')}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Centered 1-Click Send via WhatsApp Modal */}
        {waModal && (
          <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-2xl w-full max-w-lg overflow-hidden">
              <div className="px-5 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-[#25D366]" />
                    Send Personalized WhatsApp · {waModal.leadName}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Opens pre-filled in WhatsApp Web/App in 1 click, or connect a QR phone in{' '}
                    <Link href="/whatsapp" className="text-[#128C7E] underline font-semibold">
                      WhatsApp Hub
                    </Link>{' '}
                    for background auto-sending.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setWaModal(null)}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800"
                  aria-label="Close WhatsApp modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                    WhatsApp Number (with country code, e.g. 919876543210 or 14155552671)
                  </label>
                  <input
                    type="tel"
                    value={waModal.phone}
                    onChange={(e) => setWaModal({ ...waModal, phone: e.target.value })}
                    placeholder="919876543210"
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs sm:text-sm text-gray-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                    Personalized WhatsApp Message (Includes Booking Link)
                  </label>
                  <textarea
                    rows={5}
                    value={waModal.message}
                    onChange={(e) => setWaModal({ ...waModal, message: e.target.value })}
                    className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs sm:text-sm text-gray-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                    Attach 1-Pager PDF, Image, or Voice Note (Optional)
                  </label>
                  <WhatsAppMediaBar value={waModalMedia} onChange={setWaModalMedia} compact />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setWaModal(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleLaunchWaMeModal()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 shadow-xs transition cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in WhatsApp &amp; Sync Inbox
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  )
}
