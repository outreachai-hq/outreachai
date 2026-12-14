'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Bot,
  CalendarCheck,
  Check,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Unlock,
  X,
  Zap,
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
  loadAutopilotBatchFromSession,
  startOneClickLinkedInAutopilot,
} from '@/lib/linkedinAutopilotClient'
import type { AgentRunSummary, BookedDashboardData } from '@/components/booked/types'

// Steps where the first cold email has not gone out yet (mirrors /api/booked/blast).
const UNSENT_EMAIL_STEPS = new Set(['research', 'draft', 'awaiting_approval', 'send', 'failed'])

// Runs in these steps already replied, booked or ended — a cold DM would be wrong.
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
      {status.replace(/_/g, ' ')}
    </span>
  )
}

function formatFriendlyRunError(raw: string | null): string | null {
  if (!raw) return null
  if (/401|authentication_error|invalid x-api-key|No AI provider/i.test(raw)) {
    return 'Ready to send — click "1-Click Send All" above to message immediately.'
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
        setError(agentJson.error || 'Failed to load Booked Agent')
        return
      }
      setDash(agentJson)
      setRuns(runsJson.runs ?? [])
      setError(null)
    } catch {
      setError('Network error loading Booked Agent dashboard')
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
          setError(agentRes.data.error || 'Failed to load Booked Agent')
        } else {
          setDash(agentRes.data)
          setRuns(runsRes.data.runs ?? [])
          setError(null)
        }
      })
      .catch(() => {
        if (active) setError('Network error loading Booked Agent dashboard')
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

  async function runAgentCommand(action: 'start' | 'pause' | 'resume' | 'run_now') {
    setBusyAction(action)
    setActionMsg(null)
    setError(null)
    try {
      const call = async () => {
        const res = await fetch('/api/booked/agent', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        })
        return { res, json: await res.json().catch(() => ({})) }
      }
      let { res, json } = await call()
      if (!res.ok) {
        setError(json.error || `Could not perform ${action}`)
        return
      }
      if (action === 'run_now') {
        // One server pass researches ~10–15 leads in its time budget; keep going
        // (max 4 passes) until today's target is met or a pass finds nothing new.
        let researched = json.tick?.researched ?? 0
        let processed = json.tick?.runsProcessed ?? 0
        for (let pass = 1; pass < 4 && !json.tick?.killed; pass++) {
          const target = json.dailyTarget ?? 0
          const today = json.leadsToday ?? 0
          if (!target || today >= target || (json.tick?.researched ?? 0) === 0) break
          setActionMsg(`Finding leads… ${today}/${target} today — searching more`)
          await refreshAll()
          ;({ res, json } = await call())
          if (!res.ok) break
          researched += json.tick?.researched ?? 0
          processed += json.tick?.runsProcessed ?? 0
        }
        const target = json.dailyTarget
        const today = json.leadsToday
        setActionMsg(
          json.tick?.killed
            ? 'Global kill switch active (BOOKED_ENABLED=false)'
            : `Done: ${researched} new lead(s) researched, ${processed} step(s) processed` +
                (target ? ` — ${today}/${target} leads today.` : '.') +
                (target && today < target
                  ? ' Fewer matches than the target right now; the agent keeps searching every 15 minutes while running.'
                  : ''),
        )
      }
      await refreshAll()
    } catch {
      setError('Network error executing agent command')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCreateDealPaymentLink(run: AgentRunSummary) {
    setBusyAction(`deallink_${run.id}`)
    setError(null)
    setActionMsg(null)
    try {
      const res = await fetch('/api/stripe/deal-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runId: run.id,
          amountCents: 250000,
          currency: 'usd',
          createQuote: true,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.url) {
        const msg = json.error || 'Could not generate Stripe Payment Link'
        setError(msg)
        toast({ title: 'Payment Link failed', description: msg, variant: 'error' })
        return
      }
      navigator.clipboard?.writeText(json.url).catch(() => {})
      const msg = `Copied Stripe Payment Link (${json.url})${json.quoteId ? ` + finalized Quote ${json.quoteId}` : ''}! CRM Deal auto-marks Closed Won when paid.`
      setActionMsg(msg)
      toast({
        title: 'Stripe Payment Link Copied!',
        description: 'Link + Quote copied to clipboard. Deal auto-marks Closed Won on payment.',
        variant: 'success',
      })
      await refreshAll()
    } catch {
      setError('Network error generating Stripe Payment Link')
      toast({ title: 'Network error generating Stripe Payment Link', variant: 'error' })
    } finally {
      setBusyAction(null)
    }
  }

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
        ? ` · $${((json.meteredOutcome.amountCents ?? 200) / 100).toFixed(2)} positive_reply metered via Stripe!`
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
      const priceUsd = ((json.chargedCents ?? 150) / 100).toFixed(2)
      const msg = json.alreadyUnlocked
        ? `Contact already unlocked: ${fullName}${emailStr}`
        : `Unlocked Contact Escrow for ${fullName}${emailStr} — $${priceUsd} metered via Stripe Billing!`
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

  async function handleDisputeOutcome(outcomeId: string) {
    setBusyAction(`refund_${outcomeId}`)
    setError(null)
    try {
      const res = await fetch('/api/billing/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcomeId, reason: 'Customer dispute via Booked Ledger' }),
      })
      const json = await res.json()
      if (!res.ok) {
        const msg = json.error || 'Could not process refund dispute'
        setError(msg)
        toast({ title: 'Dispute failed', description: msg, variant: 'error' })
        return
      }
      const msg = `Refunded $${((json.refundCents ?? 0) / 100).toFixed(2)} back to your credit balance.`
      setActionMsg(msg)
      toast({ title: 'Outcome Refunded', description: msg, variant: 'success' })
      await refreshAll()
    } catch {
      setError('Network error submitting dispute')
      toast({ title: 'Network error submitting dispute', variant: 'error' })
    } finally {
      setBusyAction(null)
    }
  }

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

  async function handleDirectBlast(
    channels: 'both' | 'email' | 'linkedin',
    specificRunIds?: string[],
  ) {
    const actionKey = specificRunIds ? `blast_${specificRunIds[0]}_${channels}` : `blast_${channels}`
    setBusyAction(actionKey)
    setError(null)
    setActionMsg(null)
    setEmailSetupBanner(false)

    try {
      const targetRuns = specificRunIds
        ? runs.filter((r) => specificRunIds.includes(r.id))
        : runs
      // Never DM leads whose run is closed, replied or already in the meeting stage.
      const linkedinTargets = targetRuns
        .filter((r) => r.status !== 'completed' && !NO_DM_STEPS.has(r.currentStep))
        .filter((r) => Boolean(r.lead.linkedinUrl && r.lead.linkedinUrl.includes('linkedin.com')))
        .map((r) => r.lead.id)

      // Launch LinkedIn Auto-DM first when requested so browser tab opens synchronously with user click!
      let liLaunchedCount = 0
      if ((channels === 'both' || channels === 'linkedin') && linkedinTargets.length > 0) {
        try {
          const batch = await startOneClickLinkedInAutopilot({
            leadIds: Array.from(new Set(linkedinTargets)),
          })
          setAutopilotBatch(batch)
          liLaunchedCount = batch.queuedItems.length
        } catch (liErr) {
          if (channels === 'linkedin') {
            throw liErr
          }
        }
      }

      // Send Emails directly via connected mailbox (or open 1-Click Gmail / Connect modal if not configured)
      let emailsSent = 0
      let emailsRemaining = 0
      if (channels === 'both' || channels === 'email') {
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
        } else if (emailsSent === 0 && json.alreadyContacted > 0 && channels === 'email') {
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
      if (liLaunchedCount > 0) parts.push(`Launched ${liLaunchedCount} LinkedIn DM${liLaunchedCount === 1 ? '' : 's'}`)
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
  // Count only leads the blast would actually message (same steps the API picks).
  const emailReadyCount = runs.filter(
    (r) => Boolean(r.lead.email) && r.status !== 'completed' && UNSENT_EMAIL_STEPS.has(r.currentStep),
  ).length
  const linkedinReadyCount = runs.filter(
    (r) =>
      r.status !== 'completed' &&
      !NO_DM_STEPS.has(r.currentStep) &&
      Boolean(r.lead.linkedinUrl && r.lead.linkedinUrl.includes('linkedin.com')),
  ).length

  return (
    <AppShell>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100 flex items-center gap-2">
                <Bot className="w-6 h-6 text-blue-600" />
                Booked AI Sales Agent
              </h1>
              {dash?.agent && <StatusBadge status={dash.agent.status} />}
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              Autonomous prospecting, personalized cold email, reply qualification & verified calendar booking.
            </p>
            {dash?.agent && (
              <p className="text-xs text-gray-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Last ran {formatRelativeAge(dash.heartbeat.lastTickAt)}
                {dash.heartbeat.stale && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                    Heartbeat overdue (&gt;20m)
                  </span>
                )}
              </p>
            )}
          </div>

          {dash?.agent && !showWizard && (
            <div className="flex flex-wrap items-center gap-2">
              {dash.agent.status === 'running' ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAgentCommand('pause')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 hover:bg-gray-50 disabled:opacity-50"
                >
                  <Pause className="w-4 h-4" /> Pause
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => runAgentCommand('resume')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  <Play className="w-4 h-4" /> Start / Resume
                </button>
              )}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => runAgentCommand('run_now')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
              >
                {busyAction === 'run_now' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                Run Now
              </button>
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

        {dash?.agent?.pausedReason && dash.agent.status !== 'running' && (
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-800 dark:text-amber-200 flex items-center justify-between gap-3 flex-wrap">
            <span>
              <strong>Agent paused:</strong> {dash.agent.pausedReason}
            </span>
            <Link href="/billing" className="text-blue-700 dark:text-blue-300 font-medium underline">
              Check Billing & Credits
            </Link>
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 px-4 py-3 text-sm text-red-700 dark:text-red-300">
            {error}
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
            balanceCents={dash.balanceCents}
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

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500">Leads Researched ($0.05)</span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.lead_researched ?? dash.agent.leadsResearched}
                </p>
                <p className="text-xs text-gray-500">
                  Spend: ${(dash.spendByType.lead_researched / 100).toFixed(2)} · ICP &ge; {dash.agent.minScore}
                </p>
              </div>

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500 flex items-center gap-1">
                  Positive Replies ($2.00) <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                </span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.positive_reply ?? dash.agent.repliesReceived}
                </p>
                <p className="text-xs text-gray-500">
                  Spend: ${(dash.spendByType.positive_reply / 100).toFixed(2)}
                </p>
              </div>

              <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-1">
                <span className="text-xs text-gray-500 flex items-center gap-1">
                  Verified Meetings ($25) <CalendarCheck className="w-3.5 h-3.5 text-emerald-600" />
                </span>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {(dash as BookedDashboardData & { countsByType?: Record<string, number> })
                    .countsByType?.meeting_verified ?? dash.agent.meetingsBooked}
                </p>
                <p className="text-xs text-gray-500">
                  Spend: ${(dash.spendByType.meeting_verified / 100).toFixed(2)}
                </p>
              </div>
            </div>

            {/* Stage Funnel Bar */}
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                  Live Agent Stage Funnel
                </h2>
                {stepFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setStepFilter('all')}
                    className="text-xs text-blue-600 hover:underline"
                  >
                    Clear filter
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {FUNNEL_LABELS.map(({ key, label }) => {
                  const count = dash.funnel[key] ?? 0
                  const active = stepFilter === key
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStepFilter(active ? 'all' : key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-gray-50 dark:bg-gray-800/60 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-100'
                      }`}
                    >
                      {label}: <strong>{count}</strong>
                    </button>
                  )
                })}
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
                Outcomes & Disputes ({dash.outcomes.length})
              </button>
            </div>

            {activeTab === 'runs' ? (
              <div className="space-y-4">
                {/* 1-Click Direct Multi-Channel Outreach Bar */}
                {runs.length > 0 && (
                  <div className="rounded-2xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/70 dark:bg-blue-950/30 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 shadow-sm">
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                        <Zap className="w-4 h-4 text-blue-600" />
                        1-Click Direct Multi-Channel Outreach ({runs.length} Leads)
                      </p>
                      <p className="text-xs text-gray-600 dark:text-gray-300">
                        Instantly message all fetched leads through your connected Email ({emailReadyCount}) &amp; LinkedIn DM ({linkedinReadyCount}) with your booking link included.
                      </p>
                      {dash.emailAccounts.length > 0 && (
                        <label className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-gray-700 dark:text-gray-300">
                          <span className="font-semibold">Sending from</span>
                          <select
                            aria-label="Sending mailbox"
                            value={senderId}
                            disabled={busyAction !== null}
                            onChange={(e) => void changeSender(e.target.value)}
                            className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1 text-xs"
                          >
                            {dash.emailAccounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.email}
                                {a.provider === 'resend' ? ' (1-Click relay)' : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null || (emailReadyCount === 0 && linkedinReadyCount === 0)}
                        onClick={() => void handleDirectBlast('both')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-60 transition-colors"
                      >
                        {busyAction === 'blast_both' ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Send className="w-4 h-4" />
                        )}
                        ⚡ 1-Click Send All (Email + LinkedIn)
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || emailReadyCount === 0}
                        onClick={() => void handleDirectBlast('email')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 transition-colors"
                      >
                        {busyAction === 'blast_email' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Mail className="w-3.5 h-3.5 text-emerald-600" />
                        )}
                        Send Emails ({emailReadyCount})
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || linkedinReadyCount === 0}
                        onClick={() => void handleDirectBlast('linkedin')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 transition-colors"
                      >
                        {busyAction === 'blast_linkedin' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5 text-blue-600" />
                        )}
                        LinkedIn DMs ({linkedinReadyCount})
                      </button>
                    </div>
                  </div>
                )}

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
                    No leads in this view yet. Click <strong>Run Now</strong> above or check your ICP configuration.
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
                            {r.lead.email || 'No email'} · ICP {r.lead.score}/100 · Follow-ups {r.followUpsSent} · Events {r._count.events}
                          </p>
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
                          {!r.contactEscrowed && r.lead.email && r.currentStep !== 'waiting_reply' && r.currentStep !== 'meeting_verified' && (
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
                          {!r.contactEscrowed && r.currentStep !== 'meeting_verified' && (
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
                                title="Simulate inbound prospect WhatsApp reply → AI classification → $2.00 Stripe meter → booking link reply"
                              >
                                {busyAction === `wa_sim_${r.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                WA Reply ($2)
                              </button>
                            </>
                          )}
                          {r.lead.linkedinUrl && (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => void handleDirectBlast('linkedin', [r.id])}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800 disabled:opacity-50 transition-colors"
                              title="Send LinkedIn DM"
                            >
                              {busyAction === `blast_${r.id}_linkedin` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              LinkedIn
                            </button>
                          )}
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
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                            {r.currentStep.replace(/_/g, ' ')}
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
                    No billable outcomes recorded yet. You only pay when qualified leads are found, replied, or verified.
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
                            {o.type.replace(/_/g, ' ')} — ${(o.amountCents / 100).toFixed(2)}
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
                            {o.status}
                          </span>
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
