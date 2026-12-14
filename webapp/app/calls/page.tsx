'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import {
  Phone,
  Plus,
  X,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneCall,
  Clock,
  Pencil,
  Trash2,
  Search,
  Play,
  Pause,
  Square,
  RotateCcw,
  FileText,
  ExternalLink,
  User,
} from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useToast } from '@/components/ToastProvider'

const OUTCOMES = [
  {
    value: 'interested',
    label: 'Interested',
    color:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-700',
  },
  {
    value: 'not_interested',
    label: 'Not interested',
    color:
      'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-700',
  },
  {
    value: 'callback',
    label: 'Callback',
    color:
      'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700',
  },
  {
    value: 'left_voicemail',
    label: 'Left voicemail',
    color:
      'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-300 dark:border-amber-700',
  },
  {
    value: 'wrong_number',
    label: 'Wrong number',
    color:
      'bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700',
  },
] as const

const CONNECTED_OUTCOMES = new Set(['interested', 'not_interested', 'callback'])

interface Call {
  id: string
  toNumber: string
  fromNumber: string | null
  leadId?: string | null
  contactId?: string | null
  contactName?: string | null
  contactCompany?: string | null
  direction: string
  status: string
  durationSec: number | null
  notes: string | null
  outcome: string | null
  startedAt: string
  endedAt: string | null
}

interface ContactOption {
  id: string
  name: string
  company: string | null
  email: string | null
  phone?: string | null
}

type ScriptTabKey = 'discovery' | 'objection' | 'followup'

const SCRIPT_TABS: Array<{ key: ScriptTabKey; label: string }> = [
  { key: 'discovery', label: 'Discovery Opener' },
  { key: 'objection', label: 'Objection Handling' },
  { key: 'followup', label: 'Booked Follow-up' },
]

function buildScriptContent(
  tab: ScriptTabKey,
  prospectName: string,
  prospectCompany: string,
): { heading: string; lines: string[]; cue: string } {
  const firstName = prospectName.trim() ? prospectName.trim().split(/\s+/)[0] : 'there'
  const company = prospectCompany.trim() || 'your team'

  if (tab === 'discovery') {
    return {
      heading: '30-Second Pattern-Interrupt Opener',
      lines: [
        `"Hi ${firstName}, catching you with 30 seconds? I was reviewing ${company}'s outbound & pipeline workflow and had one specific question."`,
        `"How are you currently handling multi-channel follow-ups when high-intent prospects view your emails or LinkedIn profile without booking?"`,
        `"If we could automate verified calendar meetings without adding SDR headcount, would a 15-minute walkthrough this week be worth it?"`,
      ],
      cue: 'Discovery opener delivered — qualified current outbound workflow & pain points.',
    }
  }
  if (tab === 'objection') {
    return {
      heading: 'Common Objections & Pivots',
      lines: [
        `"We already have a sequence tool" → "Totally fair — most teams we work with keep their CRM and use Booked specifically for autonomous reply handling & verified meeting booking."`,
        `"Send me an email" → "Happy to! So I send something relevant to ${company} instead of a generic deck, is pipeline volume or reply-to-meeting conversion the bigger priority right now?"`,
        `"No budget this quarter" → "Understood — outcomes are metered only when a verified meeting lands on your calendar, so zero upfront seat waste."`,
      ],
      cue: 'Handled objection — clarified outcome-based value and confirmed priority.',
    }
  }
  return {
    heading: 'Lock In Next Steps & Calendar Hold',
    lines: [
      `"Great speaking with you, ${firstName}! Let's lock a 20-minute slot while we're both looking at our calendars — does tomorrow morning or Thursday afternoon work better?"`,
      `"I've sent the calendar invite with a brief 3-bullet agenda tailored to ${company}."`,
      `"Is anyone else on finance or ops who should join so we cover all technical questions in one session?"`,
    ],
    cue: 'Confirmed follow-up / discovery slot and stakeholders.',
  }
}

function OutcomeBadge({ outcome }: { outcome: string | null }) {
  if (!outcome) return <span className="text-xs text-gray-400 dark:text-gray-500">—</span>
  const meta = OUTCOMES.find((o) => o.value === outcome)
  if (!meta) return <span className="text-xs text-gray-400 dark:text-gray-500">{outcome}</span>
  return (
    <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${meta.color}`}>
      {meta.label}
    </span>
  )
}

function formatDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec < 0) return '—'
  const total = Math.floor(sec)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function formatTimerClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatTime(dateStr: string) {
  const d = new Date(dateStr)
  const now = Date.now()
  const diff = now - d.getTime()
  if (diff < 86_400_000 && diff >= 0) {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
  }
  if (diff < 7 * 86_400_000 && diff >= 0) {
    return d.toLocaleDateString('en-US', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function parseDuration(
  val: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = val.trim()
  if (!trimmed) return { ok: true, value: null }

  if (trimmed.startsWith('-')) {
    return { ok: false, error: 'Duration cannot be negative' }
  }

  if (trimmed.includes(':')) {
    const parts = trimmed.split(':')
    if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) {
      return { ok: false, error: 'Enter duration as mm:ss (e.g. 3:45) or whole seconds' }
    }
    const m = Number(parts[0])
    const s = Number(parts[1])
    if (m < 0 || s < 0 || s >= 60) {
      return { ok: false, error: 'Seconds in mm:ss must be between 00 and 59' }
    }
    const total = m * 60 + s
    if (total > 86400) {
      return { ok: false, error: 'Duration cannot exceed 24 hours (86400s)' }
    }
    return { ok: true, value: total }
  }

  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: 'Duration must be a non-negative integer or mm:ss' }
  }
  const n = Number(trimmed)
  if (!Number.isInteger(n) || n < 0 || n > 86400) {
    return { ok: false, error: 'Duration must be between 0 and 86400 seconds' }
  }
  return { ok: true, value: n }
}

function isConnectedCall(call: Call): boolean {
  if (call.outcome) {
    return CONNECTED_OUTCOMES.has(call.outcome)
  }
  return call.status === 'completed' && (call.durationSec ?? 0) > 0
}

function sanitizeTelHref(phone: string): string {
  const cleaned = phone.replace(/[^\d+*#,]/g, '')
  return `tel:${cleaned || phone.trim()}`
}

export default function CallsPage() {
  const { status } = useSession()
  const router = useRouter()
  const confirm = useConfirm()
  const { toast } = useToast()

  const [calls, setCalls] = useState<Call[]>([])
  const [contacts, setContacts] = useState<ContactOption[]>([])
  const [loading, setLoading] = useState(true)

  // Filters
  const [searchQuery, setSearchQuery] = useState('')
  const [directionFilter, setDirectionFilter] = useState<'all' | 'outbound' | 'inbound'>('all')
  const [outcomeFilter, setOutcomeFilter] = useState<string>('all')

  // Quick Log Call Modal
  const [showLog, setShowLog] = useState(false)
  const [logging, setLogging] = useState(false)
  const [form, setForm] = useState({
    toNumber: '',
    direction: 'outbound' as 'outbound' | 'inbound',
    duration: '',
    outcome: '',
    notes: '',
    leadId: '',
    contactId: '',
    prospectName: '',
  })

  // Edit Call Modal
  const [editingCall, setEditingCall] = useState<Call | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editForm, setEditForm] = useState({
    toNumber: '',
    direction: 'outbound' as 'outbound' | 'inbound',
    duration: '',
    outcome: '',
    notes: '',
  })

  // Live Call Dialer + Timer + Script Assistant Modal
  const [showDialer, setShowDialer] = useState(false)
  const [savingDialer, setSavingDialer] = useState(false)
  const [dialerContactId, setDialerContactId] = useState('')
  const [dialerLeadId, setDialerLeadId] = useState('')
  const [dialerName, setDialerName] = useState('')
  const [dialerCompany, setDialerCompany] = useState('')
  const [dialerPhone, setDialerPhone] = useState('')
  const [dialerDirection, setDialerDirection] = useState<'outbound' | 'inbound'>('outbound')
  const [dialerOutcome, setDialerOutcome] = useState('')
  const [dialerNotes, setDialerNotes] = useState('')
  const [scriptTab, setScriptTab] = useState<ScriptTabKey>('discovery')

  // Live Timer state
  const [timerSeconds, setTimerSeconds] = useState(0)
  const [timerRunning, setTimerRunning] = useState(false)
  const [timerEnded, setTimerEnded] = useState(false)
  const saveLogBtnRef = useRef<HTMLButtonElement>(null)
  const prefillHandledRef = useRef(false)

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  // Tick timer every second when running
  useEffect(() => {
    if (!timerRunning) return
    const id = setInterval(() => {
      setTimerSeconds((prev) => prev + 1)
    }, 1000)
    return () => clearInterval(id)
  }, [timerRunning])

  // Close active modal on Escape
  useEffect(() => {
    if (!showLog && !editingCall && !showDialer) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (editingCall) setEditingCall(null)
        else if (showLog) setShowLog(false)
        else if (showDialer) {
          setTimerRunning(false)
          setShowDialer(false)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [showLog, editingCall, showDialer])

  const fetchCalls = useCallback(async () => {
    try {
      const res = await fetch('/api/calls?limit=100')
      if (res.ok) {
        const d = await res.json()
        setCalls(d.calls ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchContacts = useCallback(async () => {
    try {
      const res = await fetch('/api/contacts')
      if (res.ok) {
        const d = await res.json()
        const rawList = Array.isArray(d.contacts) ? d.contacts : []
        setContacts(
          rawList.map((c: Record<string, unknown>) => {
            const cf =
              c.customFields && typeof c.customFields === 'object'
                ? (c.customFields as Record<string, unknown>)
                : {}
            const cfPhone = typeof cf.phone === 'string' ? cf.phone : null
            return {
              id: String(c.id ?? ''),
              name: String(c.name ?? ''),
              company: typeof c.company === 'string' ? c.company : null,
              email: typeof c.email === 'string' ? c.email : null,
              phone: cfPhone,
            }
          }),
        )
      }
    } catch {
      // optional contact picker fallback
    }
  }, [])

  useEffect(() => {
    if (status !== 'authenticated') return
    fetchCalls()
    fetchContacts()
  }, [status, fetchCalls, fetchContacts])

  // Support URL query prefill (?phone=...&name=...&leadId=...&contactId=...)
  useEffect(() => {
    if (typeof window === 'undefined' || prefillHandledRef.current) return
    const sp = new URLSearchParams(window.location.search)
    const phone = sp.get('phone') || sp.get('to') || ''
    const name = sp.get('name') || ''
    const leadId = sp.get('leadId') || ''
    const contactId = sp.get('contactId') || ''
    const mode = sp.get('mode') || ''

    if (phone || name || leadId || contactId) {
      prefillHandledRef.current = true
      setForm((prev) => ({
        ...prev,
        toNumber: phone,
        leadId,
        contactId,
        prospectName: name,
      }))
      setDialerPhone(phone)
      setDialerName(name)
      setDialerLeadId(leadId)
      setDialerContactId(contactId)
      if (mode === 'log') {
        setShowLog(true)
      } else {
        setShowDialer(true)
      }
    }
  }, [])

  const handleLog = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      const trimmedPhone = form.toNumber.trim()
      if (!trimmedPhone) {
        toast({ title: 'Valid phone number is required', variant: 'error' })
        return
      }
      const parsed = parseDuration(form.duration)
      if (!parsed.ok) {
        toast({ title: parsed.error, variant: 'error' })
        return
      }

      setLogging(true)
      try {
        const res = await fetch('/api/calls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toNumber: trimmedPhone,
            direction: form.direction,
            durationSec: parsed.value,
            outcome: form.outcome || null,
            notes: form.notes.trim() || null,
            leadId: form.leadId || null,
            contactId: form.contactId || null,
          }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          toast({ title: err.error || 'Failed to log call', variant: 'error' })
          return
        }
        toast({ title: 'Call logged', variant: 'success' })
        await fetchCalls()
        setShowLog(false)
        setForm({
          toNumber: '',
          direction: 'outbound',
          duration: '',
          outcome: '',
          notes: '',
          leadId: '',
          contactId: '',
          prospectName: '',
        })
      } catch {
        toast({ title: 'Network error while logging call', variant: 'error' })
      } finally {
        setLogging(false)
      }
    },
    [form, fetchCalls, toast],
  )

  const openEditModal = useCallback((call: Call) => {
    setEditingCall(call)
    setEditForm({
      toNumber: call.toNumber,
      direction: call.direction === 'inbound' ? 'inbound' : 'outbound',
      duration:
        call.durationSec !== null && call.durationSec !== undefined
          ? formatDuration(call.durationSec)
          : '',
      outcome: call.outcome ?? '',
      notes: call.notes ?? '',
    })
  }, [])

  const handleSaveEdit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault()
      if (!editingCall) return

      const trimmedPhone = editForm.toNumber.trim()
      if (!trimmedPhone) {
        toast({ title: 'Valid phone number is required', variant: 'error' })
        return
      }

      const parsed = parseDuration(editForm.duration)
      if (!parsed.ok) {
        toast({ title: parsed.error, variant: 'error' })
        return
      }

      setSavingEdit(true)
      try {
        const res = await fetch(`/api/calls/${editingCall.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toNumber: trimmedPhone,
            direction: editForm.direction,
            durationSec: parsed.value,
            outcome: editForm.outcome || null,
            notes: editForm.notes.trim() || null,
          }),
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({}))
          toast({ title: err.error || 'Failed to update call', variant: 'error' })
          return
        }
        const data = await res.json()
        setCalls((prev) =>
          prev.map((c) => (c.id === editingCall.id ? { ...c, ...data.call } : c)),
        )
        toast({ title: 'Call updated', variant: 'success' })
        setEditingCall(null)
      } catch {
        toast({ title: 'Network error while updating call', variant: 'error' })
      } finally {
        setSavingEdit(false)
      }
    },
    [editingCall, editForm, toast],
  )

  const handleDelete = useCallback(
    async (id: string) => {
      const ok = await confirm({
        title: 'Delete call record?',
        description: 'This call record will be permanently removed.',
        confirmLabel: 'Delete',
        variant: 'danger',
      })
      if (!ok) return
      setCalls((prev) => prev.filter((c) => c.id !== id))
      const res = await fetch(`/api/calls/${id}`, { method: 'DELETE' }).catch(() => null)
      if (res?.ok) {
        toast({ title: 'Call record deleted', variant: 'success' })
      } else {
        toast({ title: 'Failed to delete call record', variant: 'error' })
        fetchCalls()
      }
    },
    [confirm, toast, fetchCalls],
  )

  const handleSelectDialerContact = (contactId: string) => {
    setDialerContactId(contactId)
    if (!contactId) return
    const match = contacts.find((c) => c.id === contactId)
    if (match) {
      setDialerName(match.name)
      setDialerCompany(match.company ?? '')
      if (match.phone) {
        setDialerPhone(match.phone)
      } else {
        // Check if we have a previous call with this contact to prefill their number
        const prevCall = calls.find((c) => c.contactId === match.id || c.contactName === match.name)
        if (prevCall) setDialerPhone(prevCall.toNumber)
      }
    }
  }

  const handleEndAndLogTimer = () => {
    setTimerRunning(false)
    setTimerEnded(true)
    setTimeout(() => {
      saveLogBtnRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      saveLogBtnRef.current?.focus()
    }, 50)
  }

  const handleSaveDialerLog = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedPhone = dialerPhone.trim()
    if (!trimmedPhone) {
      toast({ title: 'Valid phone number is required', variant: 'error' })
      return
    }

    setTimerRunning(false)
    setSavingDialer(true)
    try {
      const res = await fetch('/api/calls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toNumber: trimmedPhone,
          direction: dialerDirection,
          durationSec: timerSeconds,
          outcome: dialerOutcome || null,
          notes: dialerNotes.trim() || null,
          leadId: dialerLeadId || null,
          contactId: dialerContactId || null,
        }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        toast({ title: err.error || 'Failed to save call log', variant: 'error' })
        return
      }
      toast({ title: 'Live call logged', variant: 'success' })
      await fetchCalls()
      setShowDialer(false)
      setTimerSeconds(0)
      setTimerEnded(false)
      setDialerOutcome('')
      setDialerNotes('')
      setDialerPhone('')
      setDialerName('')
      setDialerCompany('')
      setDialerContactId('')
      setDialerLeadId('')
    } catch {
      toast({ title: 'Network error while saving call log', variant: 'error' })
    } finally {
      setSavingDialer(false)
    }
  }

  // Stats (captured once per mount so render stays pure)
  const [mountedAt] = useState(() => Date.now())
  const weekAgo = mountedAt - 7 * 86_400_000
  const thisWeek = calls.filter((c) => new Date(c.startedAt).getTime() > weekAgo)
  const callsWithDuration = thisWeek.filter(
    (c): c is Call & { durationSec: number } => typeof c.durationSec === 'number',
  )
  const avgDuration =
    callsWithDuration.length > 0
      ? Math.round(
          callsWithDuration.reduce((sum, c) => sum + c.durationSec, 0) / callsWithDuration.length,
        )
      : null
  const connectedRate =
    thisWeek.length > 0
      ? Math.round((thisWeek.filter(isConnectedCall).length / thisWeek.length) * 100)
      : null

  // Filtered calls for table & mobile cards
  const filteredCalls = calls.filter((call) => {
    if (directionFilter !== 'all' && call.direction !== directionFilter) return false
    if (outcomeFilter !== 'all') {
      if (outcomeFilter === 'none') {
        if (call.outcome) return false
      } else if (call.outcome !== outcomeFilter) {
        return false
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase()
      const hay = [
        call.toNumber,
        call.notes ?? '',
        call.contactName ?? '',
        call.contactCompany ?? '',
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })

  const activeScript = buildScriptContent(scriptTab, dialerName, dialerCompany)

  if (status === 'loading' || loading) {
    return (
      <div className="p-4 md:p-8 text-center text-gray-400 dark:text-gray-500 text-sm">
        Loading…
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-6 py-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Phone className="w-5 h-5 text-emerald-500" /> Calls
            {calls.length > 0 && (
              <span className="text-sm font-normal text-gray-400 dark:text-gray-500 ml-1">
                ({calls.length})
              </span>
            )}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            Live dialer, call scripts, and outcome tracking with your prospects
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowDialer(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors shadow-sm"
          >
            <PhoneCall className="w-4 h-4" /> Start Live Call
          </button>
          <button
            type="button"
            onClick={() => setShowLog(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors"
          >
            <Plus className="w-4 h-4" /> Log a call
          </button>
        </div>
      </div>

      {/* Stats row */}
      {thisWeek.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl px-4 py-3">
            <p className="text-xs text-gray-500 dark:text-gray-400">Calls this week</p>
            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-0.5">
              {thisWeek.length}
            </p>
          </div>
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl px-4 py-3">
            <p className="text-xs text-gray-500 dark:text-gray-400">Avg duration</p>
            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-0.5">
              {avgDuration !== null ? formatDuration(avgDuration) : '—'}
            </p>
          </div>
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl px-4 py-3 col-span-2 sm:col-span-1">
            <p className="text-xs text-gray-500 dark:text-gray-400">Connection rate</p>
            <p className="text-2xl font-bold text-gray-900 dark:text-white mt-0.5">
              {connectedRate !== null ? `${connectedRate}%` : '—'}
            </p>
          </div>
        </div>
      )}

      {/* Search + Direction + Outcome filter bar */}
      {calls.length > 0 && (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-3.5 mb-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search number, prospect, or notes…"
                aria-label="Search calls"
                className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="inline-flex rounded-lg border border-gray-200 dark:border-gray-700 p-0.5 bg-gray-50 dark:bg-gray-800 self-start">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'outbound', label: 'Outbound' },
                  { key: 'inbound', label: 'Inbound' },
                ] as const
              ).map((dir) => (
                <button
                  key={dir.key}
                  type="button"
                  onClick={() => setDirectionFilter(dir.key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    directionFilter === dir.key
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                  }`}
                >
                  {dir.label}
                </button>
              ))}
            </div>
          </div>

          {/* Outcome filter pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => setOutcomeFilter('all')}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap transition-colors ${
                outcomeFilter === 'all'
                  ? 'bg-gray-900 text-white border-gray-900 dark:bg-emerald-600 dark:border-emerald-600 dark:text-white'
                  : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              All outcomes
            </button>
            {OUTCOMES.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => setOutcomeFilter(o.value)}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap transition-colors ${
                  outcomeFilter === o.value
                    ? o.color
                    : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                }`}
              >
                {o.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setOutcomeFilter('none')}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border whitespace-nowrap transition-colors ${
                outcomeFilter === 'none'
                  ? 'bg-gray-200 text-gray-800 border-gray-300 dark:bg-gray-700 dark:text-white dark:border-gray-600'
                  : 'bg-white dark:bg-gray-800 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              No outcome
            </button>
          </div>
        </div>
      )}

      {/* Call log */}
      {calls.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl px-4">
          <div className="w-16 h-16 rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-center mb-4">
            <Phone className="w-8 h-8 text-emerald-500 dark:text-emerald-400" />
          </div>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-1">
            No calls logged yet
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mb-5 max-w-sm">
            Launch the Live Call Dialer with built-in call scripts and timer, or log a completed call manually.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setShowDialer(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 transition-colors"
            >
              <PhoneCall className="w-4 h-4" /> Start Live Call
            </button>
            <button
              type="button"
              onClick={() => setShowLog(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors"
            >
              <Plus className="w-4 h-4" /> Log your first call
            </button>
          </div>
        </div>
      ) : filteredCalls.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl py-14 px-4 text-center">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
            No calls match your filters
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">
            Try clearing your search query or outcome filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('')
              setDirectionFilter('all')
              setOutcomeFilter('all')
            }}
            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
          >
            Clear all filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table (hidden on mobile <768px) */}
          <div className="hidden md:block bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50">
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      Number / Prospect
                    </th>
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      Direction
                    </th>
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      Duration
                    </th>
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      Outcome
                    </th>
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      Notes
                    </th>
                    <th className="text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide px-4 py-2.5">
                      When
                    </th>
                    <th className="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCalls.map((call) => (
                    <tr
                      key={call.id}
                      className="border-b border-gray-50 dark:border-gray-800/60 hover:bg-gray-50 dark:hover:bg-gray-800/30"
                    >
                      <td className="px-4 py-3">
                        <a
                          href={sanitizeTelHref(call.toNumber)}
                          className="font-mono text-sm font-medium text-emerald-700 dark:text-emerald-300 hover:underline inline-flex items-center gap-1"
                        >
                          <Phone className="w-3 h-3 flex-shrink-0" />
                          {call.toNumber}
                        </a>
                        {call.contactName && (
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                            {call.contactName}
                            {call.contactCompany ? ` · ${call.contactCompany}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full border ${
                            call.direction === 'inbound'
                              ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700'
                              : 'bg-gray-50 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700'
                          }`}
                        >
                          {call.direction === 'inbound' ? (
                            <PhoneIncoming className="w-3 h-3" />
                          ) : (
                            <PhoneOutgoing className="w-3 h-3" />
                          )}
                          {call.direction === 'inbound' ? 'Inbound' : 'Outbound'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 font-mono">
                          <Clock className="w-3 h-3 text-gray-400" />
                          {formatDuration(call.durationSec)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <OutcomeBadge outcome={call.outcome} />
                      </td>
                      <td className="px-4 py-3 max-w-[240px]">
                        <span
                          className="text-xs text-gray-600 dark:text-gray-300 line-clamp-2"
                          title={call.notes ?? undefined}
                        >
                          {call.notes ?? (
                            <span className="italic text-gray-300 dark:text-gray-600">—</span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="text-xs text-gray-400 dark:text-gray-500">
                          {formatTime(call.startedAt)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(call)}
                            aria-label="Edit call"
                            title="Edit call"
                            className="text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-md transition-colors p-1.5"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(call.id)}
                            aria-label="Delete call"
                            title="Delete call"
                            className="text-gray-400 hover:text-red-600 dark:text-gray-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md transition-colors p-1.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card Layout (shown on <768px so 390x844 has zero clipped columns) */}
          <div className="md:hidden space-y-3">
            {filteredCalls.map((call) => (
              <div
                key={call.id}
                className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <a
                      href={sanitizeTelHref(call.toNumber)}
                      className="font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:underline inline-flex items-center gap-1.5 break-all"
                    >
                      <Phone className="w-3.5 h-3.5 flex-shrink-0" />
                      {call.toNumber}
                    </a>
                    {call.contactName && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                        {call.contactName}
                        {call.contactCompany ? ` · ${call.contactCompany}` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(call)}
                      aria-label="Edit call"
                      title="Edit call"
                      className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(call.id)}
                      aria-label="Delete call"
                      title="Delete call"
                      className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 dark:text-gray-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full border ${
                      call.direction === 'inbound'
                        ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-700'
                        : 'bg-gray-50 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700'
                    }`}
                  >
                    {call.direction === 'inbound' ? (
                      <PhoneIncoming className="w-3 h-3" />
                    ) : (
                      <PhoneOutgoing className="w-3 h-3" />
                    )}
                    {call.direction === 'inbound' ? 'Inbound' : 'Outbound'}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 font-mono">
                    <Clock className="w-3 h-3 text-gray-400" />
                    {formatDuration(call.durationSec)}
                  </span>
                  <OutcomeBadge outcome={call.outcome} />
                  <span className="text-xs text-gray-400 dark:text-gray-500 ml-auto">
                    {formatTime(call.startedAt)}
                  </span>
                </div>

                {call.notes && (
                  <p className="text-xs text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-800/70 rounded-lg px-3 py-2 leading-relaxed break-words">
                    {call.notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {/* Live Call Dialer & Timer + Call Script Assistant Modal */}
      {showDialer && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] flex items-center justify-center z-50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-dialer-title"
          onClick={() => {
            setTimerRunning(false)
            setShowDialer(false)
          }}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center">
                  <PhoneCall className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <div>
                  <h2
                    id="live-dialer-title"
                    className="text-base font-semibold text-gray-900 dark:text-white"
                  >
                    Live Call Dialer &amp; Script Assistant
                  </h2>
                  {dialerName && (
                    <p className="text-xs text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
                      <User className="w-3 h-3" />
                      Prospect: {dialerName}
                      {dialerCompany ? ` (${dialerCompany})` : ''}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setTimerRunning(false)
                  setShowDialer(false)
                }}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveDialerLog} className="p-5 space-y-5">
              {/* Prospect Picker + Phone Input + System Dialer Link */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Pick prospect <span className="text-gray-400">(optional)</span>
                  </label>
                  <select
                    value={dialerContactId}
                    onChange={(e) => handleSelectDialerContact(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">Manual phone entry…</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.company ? ` — ${c.company}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Phone number <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="tel"
                    value={dialerPhone}
                    onChange={(e) => setDialerPhone(e.target.value)}
                    placeholder="+1 555 123 4567"
                    required
                    className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
                  />
                </div>
              </div>

              {/* Live Timer & Dialer Bar */}
              <div className="bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div
                    className={`px-3.5 py-2 rounded-xl font-mono text-2xl font-bold tracking-wider border ${
                      timerRunning
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-700'
                        : 'bg-white text-gray-900 border-gray-200 dark:bg-gray-900 dark:text-white dark:border-gray-700'
                    }`}
                    aria-live="off"
                  >
                    {formatTimerClock(timerSeconds)}
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                      {timerRunning
                        ? 'Call in progress…'
                        : timerEnded
                          ? 'Call ended — select outcome & save below'
                          : 'Ready to dial'}
                    </p>
                    <a
                      href={dialerPhone.trim() ? sanitizeTelHref(dialerPhone) : 'tel:'}
                      onClick={(e) => {
                        if (!dialerPhone.trim()) {
                          e.preventDefault()
                          toast({ title: 'Enter a phone number first', variant: 'error' })
                        }
                      }}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open System Dialer
                    </a>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!timerRunning ? (
                    <button
                      type="button"
                      onClick={() => {
                        setTimerEnded(false)
                        setTimerRunning(true)
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" /> Start Timer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setTimerRunning(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold transition-colors"
                    >
                      <Pause className="w-3.5 h-3.5" /> Pause
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleEndAndLogTimer}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Square className="w-3.5 h-3.5" /> End &amp; Log
                  </button>

                  {timerSeconds > 0 && !timerRunning && (
                    <button
                      type="button"
                      onClick={() => {
                        setTimerSeconds(0)
                        setTimerEnded(false)
                      }}
                      aria-label="Reset timer"
                      title="Reset timer"
                      className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Built-in Call Script Assistant Tabs */}
              <div className="border border-indigo-100 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-semibold text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    Call Script Assistant
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {SCRIPT_TABS.map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setScriptTab(tab.key)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          scriptTab === tab.key
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 mb-2">
                  {activeScript.heading}
                </p>
                <ul className="space-y-1.5 text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                  {activeScript.lines.map((line, idx) => (
                    <li
                      key={idx}
                      className="bg-white/90 dark:bg-gray-900/80 border border-indigo-100/80 dark:border-gray-800 rounded-lg px-3 py-2"
                    >
                      {line}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() =>
                    setDialerNotes((prev) =>
                      prev.trim() ? `${prev.trim()}\n${activeScript.cue}` : activeScript.cue,
                    )
                  }
                  className="mt-2.5 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  + Insert note cue
                </button>
              </div>

              {/* Direction & Outcome */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Direction
                  </label>
                  <div className="flex gap-2">
                    {(['outbound', 'inbound'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDialerDirection(d)}
                        className={`flex-1 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                          dialerDirection === d
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                            : 'border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-gray-300'
                        }`}
                      >
                        {d === 'outbound' ? (
                          <PhoneOutgoing className="w-3.5 h-3.5" />
                        ) : (
                          <PhoneIncoming className="w-3.5 h-3.5" />
                        )}
                        {d === 'outbound' ? 'Outbound' : 'Inbound'}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Outcome
                  </label>
                  <select
                    value={dialerOutcome}
                    onChange={(e) => setDialerOutcome(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">No outcome</option>
                    {OUTCOMES.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Call notes
                </label>
                <textarea
                  value={dialerNotes}
                  onChange={(e) => setDialerNotes(e.target.value)}
                  placeholder="Key takeaways, objections, or follow-up items…"
                  rows={3}
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setTimerRunning(false)
                    setShowDialer(false)
                  }}
                  className="flex-1 px-4 py-2.5 rounded-lg border border-gray-200 dark:border-gray-700 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  ref={saveLogBtnRef}
                  type="submit"
                  disabled={savingDialer || !dialerPhone.trim()}
                  className="flex-1 px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                  {savingDialer
                    ? 'Saving…'
                    : `Save Call Log (${formatTimerClock(timerSeconds)})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Log Call Modal */}
      {showLog && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] flex items-center justify-center z-50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="log-call-title"
          onClick={() => setShowLog(false)}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800">
              <h2
                id="log-call-title"
                className="text-base font-semibold text-gray-900 dark:text-white"
              >
                Log a call
              </h2>
              <button
                type="button"
                onClick={() => setShowLog(false)}
                aria-label="Close modal"
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleLog} className="px-5 py-4 space-y-4">
              {form.prospectName && (
                <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-lg px-3 py-2">
                  Prospect: {form.prospectName}
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Phone number
                </label>
                <input
                  type="tel"
                  value={form.toNumber}
                  onChange={(e) => setForm((f) => ({ ...f, toNumber: e.target.value }))}
                  placeholder="+1 555 123 4567"
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Direction
                </label>
                <div className="flex gap-2">
                  {(['outbound', 'inbound'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, direction: d }))}
                      className={`flex-1 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                        form.direction === d
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      {d === 'outbound' ? (
                        <PhoneOutgoing className="w-3.5 h-3.5" />
                      ) : (
                        <PhoneIncoming className="w-3.5 h-3.5" />
                      )}
                      {d === 'outbound' ? 'Outbound' : 'Inbound'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Duration <span className="text-gray-400">(mm:ss or seconds)</span>
                </label>
                <input
                  type="text"
                  value={form.duration}
                  onChange={(e) => setForm((f) => ({ ...f, duration: e.target.value }))}
                  placeholder="3:45 or 225"
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Outcome
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, outcome: '' }))}
                    className={`py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      !form.outcome
                        ? 'border-gray-400 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                        : 'border-gray-200 dark:border-gray-700 text-gray-400 hover:border-gray-300'
                    }`}
                  >
                    No outcome
                  </button>
                  {OUTCOMES.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, outcome: o.value }))}
                      className={`py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        form.outcome === o.value
                          ? o.color
                          : 'border-gray-200 dark:border-gray-700 text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Notes <span className="text-gray-400">(optional)</span>
                </label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="What was discussed?"
                  rows={3}
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowLog(false)}
                  className="flex-1 px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={logging || !form.toNumber.trim()}
                  className="flex-1 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                  {logging ? 'Logging…' : 'Log call'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Call Modal */}
      {editingCall && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-[1px] flex items-center justify-center z-50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-call-title"
          onClick={() => setEditingCall(null)}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 dark:border-gray-800">
              <h2
                id="edit-call-title"
                className="text-base font-semibold text-gray-900 dark:text-white"
              >
                Edit call
              </h2>
              <button
                type="button"
                onClick={() => setEditingCall(null)}
                aria-label="Close modal"
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="px-5 py-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Phone number
                </label>
                <input
                  type="tel"
                  value={editForm.toNumber}
                  onChange={(e) => setEditForm((f) => ({ ...f, toNumber: e.target.value }))}
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Direction
                </label>
                <div className="flex gap-2">
                  {(['outbound', 'inbound'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setEditForm((f) => ({ ...f, direction: d }))}
                      className={`flex-1 py-2 rounded-lg border text-xs font-medium transition-colors flex items-center justify-center gap-1.5 ${
                        editForm.direction === d
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                          : 'border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      {d === 'outbound' ? (
                        <PhoneOutgoing className="w-3.5 h-3.5" />
                      ) : (
                        <PhoneIncoming className="w-3.5 h-3.5" />
                      )}
                      {d === 'outbound' ? 'Outbound' : 'Inbound'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Duration <span className="text-gray-400">(mm:ss or seconds)</span>
                </label>
                <input
                  type="text"
                  value={editForm.duration}
                  onChange={(e) => setEditForm((f) => ({ ...f, duration: e.target.value }))}
                  placeholder="3:45 or 225"
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Outcome
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditForm((f) => ({ ...f, outcome: '' }))}
                    className={`py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      !editForm.outcome
                        ? 'border-gray-400 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200'
                        : 'border-gray-200 dark:border-gray-700 text-gray-400 hover:border-gray-300'
                    }`}
                  >
                    No outcome
                  </button>
                  {OUTCOMES.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => setEditForm((f) => ({ ...f, outcome: o.value }))}
                      className={`py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        editForm.outcome === o.value
                          ? o.color
                          : 'border-gray-200 dark:border-gray-700 text-gray-400 hover:border-gray-300'
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Notes
                </label>
                <textarea
                  value={editForm.notes}
                  onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="What was discussed?"
                  rows={3}
                  className="w-full px-3 py-2 text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-none"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingCall(null)}
                  className="flex-1 px-4 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit || !editForm.toNumber.trim()}
                  className="flex-1 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                  {savingEdit ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
