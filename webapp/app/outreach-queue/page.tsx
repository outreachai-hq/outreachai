'use client'

// Plan 8 — Outreach Queue. Three-pane: filter sidebar · draft list · editor.
//
// Keyboard shortcuts (skipped when an input/textarea has focus):
//   j / ArrowDown  — next draft
//   k / ArrowUp    — previous
//   a              — approve + send (5s undo safety net)
//   r              — reject
//   e              — focus body editor

import { useEffect, useState, useCallback, useRef } from 'react'
import { HelpPanel } from '@/components/HelpPanel'
import { useToast } from '@/components/ToastProvider'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import {
  ListOrdered, X as XIcon, Send, Calendar, Loader2,
  Mail, MessageSquare, Sparkles, AlertCircle, Link2,
  ArrowLeft, ExternalLink, Building2, User, Clock, Megaphone,
} from 'lucide-react'

type DraftRecipient = {
  name: string
  email?: string | null
  phone?: string | null
  company?: string | null
  linkedinUrl?: string | null
}

type Draft = {
  id:             string
  channel:        'email' | 'linkedin' | 'sms' | 'whatsapp'
  subject:        string | null
  body:           string
  conversationId: string | null
  leadId:         string | null
  contactId:      string | null
  campaignId:     string | null
  status:         'pending' | 'edited' | 'approved' | 'sent' | 'rejected' | 'expired'
  scheduledFor:   string | null
  source:         string
  createdByAi:    boolean
  priority:       number
  createdAt:      string
  updatedAt:      string
  recipient?:     DraftRecipient | null
  campaignName?:  string | null
}

const STATUS_TABS: Array<{ key: string; label: string }> = [
  { key: 'open',     label: 'Pending'   },  // server default = pending + edited
  { key: 'sent',     label: 'Sent'      },
  { key: 'rejected', label: 'Rejected'  },
]

const CHANNEL_FILTERS: Array<{ key: string; label: string }> = [
  { key: '',         label: 'All'      },
  { key: 'email',    label: 'Email'    },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'whatsapp', label: 'WhatsApp' },
]

function channelIcon(c: Draft['channel']) {
  if (c === 'email')    return <Mail className="w-3.5 h-3.5" />
  if (c === 'linkedin') return <Link2 className="w-3.5 h-3.5" />
  if (c === 'whatsapp') return <MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
  return <MessageSquare className="w-3.5 h-3.5" />
}

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

// Module-level so the React Compiler purity rule does not flag Date.now() inside the component.
function isInFuture(date: Date): boolean {
  return date.getTime() > Date.now()
}

function getSchedulePresets(): Array<{ label: string; getDate: () => Date }> {
  return [
    {
      label: 'In 1 hour',
      getDate: () => new Date(Date.now() + 60 * 60 * 1000),
    },
    {
      label: 'Tomorrow 9:00 AM',
      getDate: () => {
        const d = new Date()
        d.setDate(d.getDate() + 1)
        d.setHours(9, 0, 0, 0)
        return d
      },
    },
    {
      label: 'Next Monday 9:00 AM',
      getDate: () => {
        const d = new Date()
        const day = d.getDay() // 0 = Sun, 1 = Mon, ...
        const daysUntilMonday = ((8 - day) % 7) || 7
        d.setDate(d.getDate() + daysUntilMonday)
        d.setHours(9, 0, 0, 0)
        return d
      },
    },
  ]
}

export default function OutreachQueuePage() {
  const { status } = useSession()
  const router = useRouter()
  const { toast } = useToast()

  const [statusFilter, setStatusFilter]     = useState<string>('open')
  const [channelFilter, setChannelFilter]   = useState<string>('')
  const [drafts, setDrafts]                 = useState<Draft[]>([])
  const [loading, setLoading]               = useState(true)
  const [selectedId, setSelectedId]         = useState<string | null>(null)
  const [mobileShowEditor, setMobileShowEditor] = useState(false)
  const [editingBody, setEditingBody]       = useState('')
  const [editingSubject, setEditingSubject] = useState('')
  const [acting, setActing]                 = useState(false)
  const [error, setError]                   = useState<string | null>(null)
  const [waMeHandoff, setWaMeHandoff]       = useState<{ url: string; name?: string | null } | null>(null)

  // Schedule popover state
  const [scheduleOpen, setScheduleOpen]     = useState(false)
  const [scheduleValue, setScheduleValue]   = useState('')
  const [scheduling, setScheduling]         = useState(false)
  const [scheduleError, setScheduleError]   = useState<string | null>(null)

  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const schedulePopoverRef = useRef<HTMLDivElement>(null)
  const pendingSendsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  const fetchList = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (statusFilter !== 'open') params.set('status', statusFilter)
    if (channelFilter)           params.set('channel', channelFilter)
    const res = await fetch(`/api/drafts?${params}`)
    if (!res.ok) { setLoading(false); return }
    const { drafts: rows } = await res.json()
    setDrafts(rows ?? [])
    setLoading(false)
  }, [statusFilter, channelFilter])

  useEffect(() => { if (status === 'authenticated') fetchList() }, [status, fetchList])

  useEffect(() => {
    if (drafts.length === 0) {
      setSelectedId(null)
      setMobileShowEditor(false)
      return
    }
    if (!drafts.some((d) => d.id === selectedId)) setSelectedId(drafts[0].id)
  }, [drafts, selectedId])

  const selected = drafts.find((d) => d.id === selectedId) ?? null

  useEffect(() => {
    setEditingBody(selected?.body ?? '')
    setEditingSubject(selected?.subject ?? '')
    setError(null)
    setScheduleOpen(false)
    setScheduleError(null)
  }, [selectedId, selected?.body, selected?.subject])

  // Close schedule popover on outside click or Escape
  useEffect(() => {
    if (!scheduleOpen) return
    function onDocMouseDown(e: MouseEvent) {
      if (schedulePopoverRef.current && !schedulePopoverRef.current.contains(e.target as Node)) {
        setScheduleOpen(false)
      }
    }
    function onDocKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setScheduleOpen(false)
    }
    document.addEventListener('mousedown', onDocMouseDown)
    document.addEventListener('keydown', onDocKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown)
      document.removeEventListener('keydown', onDocKeyDown)
    }
  }, [scheduleOpen])

  const persistEdits = useCallback(async () => {
    if (!selected) return
    if (editingBody === selected.body && editingSubject === (selected.subject ?? '')) return
    const res = await fetch(`/api/drafts/${selected.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: editingBody, subject: editingSubject || null }),
    })
    if (res.ok) {
      const { draft } = await res.json()
      setDrafts((prev) => prev.map((d) => (d.id === draft.id ? { ...d, ...draft } : d)))
    }
  }, [selected, editingBody, editingSubject])

  const restoreDraft = useCallback((draft: Draft, index: number) => {
    setDrafts((prev) => {
      if (prev.some((d) => d.id === draft.id)) return prev
      const next = [...prev]
      const insertAt = Math.max(0, Math.min(index, next.length))
      next.splice(insertAt, 0, draft)
      return next
    })
    setSelectedId(draft.id)
  }, [])

  const approve = useCallback(async () => {
    if (!selected || acting) return
    if (selected.status === 'sent' || selected.status === 'rejected') return
    if (pendingSendsRef.current.has(selected.id)) return

    setError(null)
    await persistEdits()

    const draftSnapshot: Draft = {
      ...selected,
      body: editingBody,
      subject: editingSubject || null,
    }
    const draftIndex = drafts.findIndex((d) => d.id === draftSnapshot.id)

    // Optimistically remove from list
    setDrafts((prev) => prev.filter((d) => d.id !== draftSnapshot.id))

    const executeApproveSend = async () => {
      pendingSendsRef.current.delete(draftSnapshot.id)
      try {
        const res = await fetch(`/api/drafts/${draftSnapshot.id}/approve-send`, { method: 'POST' })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) {
          const errMsg = d.error ?? `Send failed (${res.status})`
          if (isMountedRef.current) {
            restoreDraft(draftSnapshot, draftIndex)
            setError(errMsg)
          }
          toast({
            title: 'Send failed',
            description: errMsg,
            variant: 'error',
          })
          return
        }
        if (d.waMeUrl) {
          if (isMountedRef.current) {
            setWaMeHandoff({ url: d.waMeUrl, name: draftSnapshot.recipient?.name ?? null })
          }
          try {
            window.open(d.waMeUrl, '_blank', 'noopener,noreferrer')
          } catch {}
          toast({
            title: 'Opened in WhatsApp Web →',
            description: draftSnapshot.recipient?.name
              ? `Pre-filled WhatsApp message for ${draftSnapshot.recipient.name} (logged to Inbox).`
              : 'Pre-filled WhatsApp message opened and logged to Inbox.',
            variant: 'success',
            durationMs: 9000,
            action: {
              label: 'Opened in WhatsApp Web →',
              onClick: () => {
                window.open(d.waMeUrl, '_blank', 'noopener,noreferrer')
              },
            },
          })
          return
        }
        toast({
          title: 'Message sent',
          description: draftSnapshot.recipient?.name
            ? `Sent to ${draftSnapshot.recipient.name}`
            : 'Draft approved and sent.',
          variant: 'success',
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Network error while sending'
        if (isMountedRef.current) {
          restoreDraft(draftSnapshot, draftIndex)
          setError(errMsg)
        }
        toast({
          title: 'Send failed',
          description: errMsg,
          variant: 'error',
        })
      }
    }

    // Dispatch WhatsApp drafts immediately on click so window.open(wa.me) keeps user gesture context
    if (draftSnapshot.channel === 'whatsapp') {
      void executeApproveSend()
      return
    }

    const timer = setTimeout(() => {
      void executeApproveSend()
    }, 5000)

    pendingSendsRef.current.set(draftSnapshot.id, timer)

    toast({
      title: 'Sending in 5 seconds…',
      description: draftSnapshot.recipient?.name
        ? `To ${draftSnapshot.recipient.name}`
        : draftSnapshot.subject ?? undefined,
      variant: 'info',
      durationMs: 5000,
      action: {
        label: 'Undo',
        onClick: () => {
          const pendingTimer = pendingSendsRef.current.get(draftSnapshot.id)
          if (pendingTimer) {
            clearTimeout(pendingTimer)
            pendingSendsRef.current.delete(draftSnapshot.id)
            if (isMountedRef.current) {
              restoreDraft(draftSnapshot, draftIndex)
            }
            toast({
              title: 'Send cancelled',
              description: 'Draft restored to your queue.',
              variant: 'info',
            })
          }
        },
      },
    })
  }, [selected, acting, persistEdits, editingBody, editingSubject, drafts, restoreDraft, toast])

  const reject = useCallback(async () => {
    if (!selected || acting) return
    if (selected.status === 'sent' || selected.status === 'rejected') return
    setActing(true); setError(null)
    const target = selected
    const res = await fetch(`/api/drafts/${target.id}/reject`, { method: 'POST' })
    setActing(false)
    if (!res.ok) {
      const d = await res.json().catch(() => ({}))
      const errMsg = d.error ?? 'Reject failed'
      setError(errMsg)
      toast({ title: 'Reject failed', description: errMsg, variant: 'error' })
      return
    }
    setDrafts((prev) => prev.filter((d) => d.id !== target.id))
    toast({
      title: 'Draft rejected',
      description: target.recipient?.name ? `Skipped draft for ${target.recipient.name}` : undefined,
      variant: 'info',
    })
  }, [selected, acting, toast])

  function toggleSchedulePopover() {
    if (!selected) return
    if (!scheduleOpen) {
      const initial = selected.scheduledFor && new Date(selected.scheduledFor).getTime() > Date.now()
        ? new Date(selected.scheduledFor)
        : new Date(Date.now() + 60 * 60 * 1000)
      setScheduleValue(toDatetimeLocalValue(initial))
      setScheduleError(null)
    }
    setScheduleOpen((o) => !o)
  }

  async function submitSchedule(targetDate: Date | null) {
    if (!selected || scheduling) return
    setScheduleError(null)

    if (targetDate !== null) {
      if (!Number.isFinite(targetDate.getTime())) {
        setScheduleError('Please choose a valid date and time.')
        return
      }
      if (!isInFuture(targetDate)) {
        setScheduleError('Scheduled time must be in the future.')
        return
      }
    }

    setScheduling(true)
    try {
      const res = await fetch(`/api/drafts/${selected.id}/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scheduledFor: targetDate ? targetDate.toISOString() : null }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        const errMsg = d.error ?? 'Schedule failed'
        setScheduleError(errMsg)
        toast({ title: 'Schedule failed', description: errMsg, variant: 'error' })
        return
      }
      const nextIso = targetDate ? targetDate.toISOString() : null
      setDrafts((prev) => prev.map((d) => (d.id === selected.id ? { ...d, scheduledFor: nextIso } : d)))
      setScheduleOpen(false)
      if (targetDate) {
        toast({
          title: 'Draft scheduled',
          description: `Will send on ${targetDate.toLocaleString()}`,
          variant: 'success',
        })
      } else {
        toast({
          title: 'Schedule cleared',
          description: 'Draft returned to unscheduled pending status.',
          variant: 'info',
        })
      }
    } catch {
      setScheduleError('Network error while scheduling.')
      toast({ title: 'Schedule failed', description: 'Please try again.', variant: 'error' })
    } finally {
      setScheduling(false)
    }
  }

  function handleCustomScheduleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!scheduleValue) {
      setScheduleError('Please pick a date and time.')
      return
    }
    submitSchedule(new Date(scheduleValue))
  }

  // Keyboard nav — listen on document; skip when an input/textarea/select is focused
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const ids = drafts.map((d) => d.id)
      const i = selectedId ? ids.indexOf(selectedId) : -1
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault()
        if (i < ids.length - 1) setSelectedId(ids[i + 1])
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault()
        if (i > 0) setSelectedId(ids[i - 1])
      } else if (e.key === 'a') { e.preventDefault(); approve() }
      else if   (e.key === 'r') { e.preventDefault(); reject() }
      else if   (e.key === 'e') { e.preventDefault(); bodyRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drafts, selectedId, approve, reject])

  const isActionDisabled = !selected || acting || selected.status === 'sent' || selected.status === 'rejected'

  return (
    <div className="flex flex-col md:flex-row h-[calc(100dvh-2.75rem)] overflow-hidden bg-white dark:bg-gray-950">
      {/* ── Desktop filter sidebar (>= lg) ── */}
      <aside className="hidden lg:flex lg:flex-col w-48 flex-shrink-0 border-r border-gray-200 dark:border-gray-800 p-4 bg-gray-50 dark:bg-gray-900">
        <div className="flex items-center gap-2 mb-4">
          <ListOrdered className="w-4 h-4 text-blue-600" />
          <h1 className="text-sm font-bold text-gray-900 dark:text-white">Outreach Queue</h1>
        </div>
        <nav className="space-y-0.5 mb-6">
          {STATUS_TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setStatusFilter(t.key)}
              className={`w-full text-left px-2.5 py-1.5 text-sm font-medium rounded-md transition-colors ${
                statusFilter === t.key
                  ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-200'
                  : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <p className="text-[10px] uppercase tracking-wider text-gray-400 mb-2">Channel</p>
        <div className="flex flex-col gap-1">
          {CHANNEL_FILTERS.map((c) => (
            <button
              key={c.key}
              onClick={() => setChannelFilter(c.key)}
              className={`text-left px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                channelFilter === c.key
                  ? 'bg-gray-200 dark:bg-gray-800 text-gray-900 dark:text-white'
                  : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-gray-400 mt-auto pt-6 leading-relaxed">
          <kbd className="font-mono">j / k</kbd> nav · <kbd className="font-mono">a</kbd> send ·{' '}
          <kbd className="font-mono">r</kbd> reject · <kbd className="font-mono">e</kbd> edit
        </p>
      </aside>

      {/* ── Main content column ── */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
        {waMeHandoff && (
          <div className="flex items-center justify-between gap-3 px-4 py-2 bg-emerald-50 dark:bg-emerald-950/60 border-b border-emerald-200 dark:border-emerald-800 flex-shrink-0">
            <span className="text-xs font-medium text-emerald-900 dark:text-emerald-100">
              WhatsApp draft logged{waMeHandoff.name ? ` for ${waMeHandoff.name}` : ''} — finish sending in 1 click:
            </span>
            <div className="flex items-center gap-2 flex-shrink-0">
              <a
                href={waMeHandoff.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-white bg-[#25D366] hover:bg-[#1ebe5d] px-2.5 py-1 rounded-md transition-colors"
              >
                Opened in WhatsApp Web →
              </a>
              <button
                type="button"
                onClick={() => setWaMeHandoff(null)}
                aria-label="Dismiss WhatsApp Web banner"
                className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 p-0.5 rounded"
              >
                <XIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
        {/* ── Compact top filter bar (< lg) ── */}
        <div className="lg:hidden flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 flex-shrink-0">
          <div className="flex items-center gap-2">
            <ListOrdered className="w-4 h-4 text-blue-600" />
            <h1 className="text-sm font-bold text-gray-900 dark:text-white">Outreach Queue</h1>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar max-w-full">
            <div className="flex gap-0.5 bg-gray-200/70 dark:bg-gray-800 rounded-lg p-0.5 flex-shrink-0">
              {STATUS_TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setStatusFilter(t.key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === t.key
                      ? 'bg-white dark:bg-gray-700 text-blue-700 dark:text-blue-200 shadow-sm'
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex gap-0.5 bg-gray-200/70 dark:bg-gray-800 rounded-lg p-0.5 flex-shrink-0">
              {CHANNEL_FILTERS.map((c) => (
                <button
                  key={c.key}
                  onClick={() => setChannelFilter(c.key)}
                  className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    channelFilter === c.key
                      ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ── Draft list + Editor split ── */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* ── Draft list ── */}
          <div
            className={`${
              mobileShowEditor ? 'hidden md:block' : 'block'
            } w-full md:w-80 flex-shrink-0 border-r border-gray-200 dark:border-gray-800 overflow-y-auto`}
          >
            {loading ? (
              <div className="p-4 space-y-2">
                {[...Array(4)].map((_, i) => (
                  <div key={i} className="h-20 bg-gray-100 dark:bg-gray-800 rounded-lg animate-pulse" />
                ))}
              </div>
            ) : drafts.length === 0 ? (
              <div className="p-8 text-center text-sm text-gray-400">
                No drafts {statusFilter === 'open' ? 'waiting for review' : `in "${statusFilter}"`}.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {drafts.map((d) => {
                  const isSel = d.id === selectedId
                  return (
                    <li key={d.id}>
                      <button
                        onClick={() => {
                          setSelectedId(d.id)
                          setMobileShowEditor(true)
                        }}
                        className={`w-full text-left px-4 py-3 transition-colors ${
                          isSel
                            ? 'bg-blue-50 dark:bg-blue-950/30 border-l-2 border-blue-600'
                            : 'border-l-2 border-transparent hover:bg-gray-50 dark:hover:bg-gray-800'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-gray-400 flex-shrink-0">{channelIcon(d.channel)}</span>
                          {d.channel === 'whatsapp' && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/40 border border-emerald-200 dark:border-emerald-800 px-1.5 py-0.5 rounded">
                              WhatsApp
                            </span>
                          )}
                          {d.createdByAi && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-200 bg-violet-100 dark:bg-violet-900/40 px-1.5 py-0.5 rounded">
                              <Sparkles className="w-2.5 h-2.5" /> AI
                            </span>
                          )}
                          {d.status === 'edited' && (
                            <span className="text-[10px] text-amber-600 font-medium">edited</span>
                          )}
                          {d.scheduledFor && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-blue-700 dark:text-blue-200">
                              <Calendar className="w-2.5 h-2.5" /> scheduled
                            </span>
                          )}
                          <span className="ml-auto text-[10px] text-gray-400 flex-shrink-0">{timeAgo(d.createdAt)}</span>
                        </div>

                        {/* Recipient info */}
                        <div className="flex items-center gap-1.5 min-w-0 mb-0.5">
                          {d.recipient ? (
                            <>
                              <span className="text-xs font-semibold text-gray-900 dark:text-white truncate">
                                {d.recipient.name}
                              </span>
                              {d.recipient.company && (
                                <span className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                  · {d.recipient.company}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-xs italic text-gray-400 dark:text-gray-500">
                              Recipient not linked
                            </span>
                          )}
                        </div>

                        {(d.recipient?.email || d.campaignName || d.recipient?.linkedinUrl) && (
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            {d.recipient?.email && (
                              <span className="text-[10px] text-gray-400 dark:text-gray-500 truncate max-w-[165px]">
                                {d.recipient.email}
                              </span>
                            )}
                            {d.recipient?.linkedinUrl && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-blue-600 dark:text-blue-400">
                                <Link2 className="w-2.5 h-2.5" /> LinkedIn
                              </span>
                            )}
                            {d.campaignName && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 truncate max-w-[140px]">
                                <Megaphone className="w-2.5 h-2.5 flex-shrink-0" />
                                <span className="truncate">{d.campaignName}</span>
                              </span>
                            )}
                          </div>
                        )}

                        {d.subject && (
                          <p className="text-xs font-medium text-gray-800 dark:text-gray-200 truncate">{d.subject}</p>
                        )}
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{d.body}</p>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {/* ── Editor pane ── */}
          <div
            className={`${
              mobileShowEditor ? 'flex' : 'hidden md:flex'
            } flex-1 min-w-0 overflow-y-auto flex-col`}
          >
            {!selected ? (
              <div className="flex-1 flex items-center justify-center text-sm text-gray-400">
                Select a draft from the list.
              </div>
            ) : (
              <>
                <div className="px-4 md:px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <button
                      onClick={() => setMobileShowEditor(false)}
                      className="md:hidden flex-shrink-0 -ml-1 mt-0.5 p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                      aria-label="Back to drafts"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    <div className="min-w-0">
                      {/* Recipient details */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900 dark:text-white">
                          <User className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                          {selected.recipient ? (
                            selected.recipient.name
                          ) : (
                            <span className="italic font-normal text-gray-400 dark:text-gray-500">
                              Recipient not linked
                            </span>
                          )}
                        </span>
                        {selected.channel === 'whatsapp' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/40 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-full">
                            <MessageSquare className="w-3 h-3" />
                            WhatsApp
                          </span>
                        )}
                        {selected.recipient?.company && (
                          <span className="inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded-full">
                            <Building2 className="w-3 h-3 text-gray-400" />
                            {selected.recipient.company}
                          </span>
                        )}
                        {selected.recipient?.email && (
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {selected.recipient.email}
                          </span>
                        )}
                        {selected.recipient?.phone && (
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {selected.recipient.phone}
                          </span>
                        )}
                        {selected.recipient?.linkedinUrl && (
                          <a
                            href={selected.recipient.linkedinUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            LinkedIn <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {selected.campaignName && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 px-2 py-0.5 rounded-full">
                            <Megaphone className="w-3 h-3" />
                            {selected.campaignName}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-gray-400 mt-1">
                        {selected.source === 'ai'              && 'AI auto-draft'}
                        {selected.source === 'sequence_manual' && 'Sequence manual step'}
                        {selected.source === 'manual_draft'    && 'Manual draft'}
                        {' · '}{selected.channel}
                        {selected.scheduledFor && ` · scheduled for ${new Date(selected.scheduledFor).toLocaleString()}`}
                      </p>
                      <h2 className="text-base font-bold text-gray-900 dark:text-white mt-1 truncate">
                        {selected.subject ?? '(no subject)'}
                      </h2>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                    {/* Schedule button + inline popover */}
                    <div className="relative" ref={schedulePopoverRef}>
                      <button
                        onClick={toggleSchedulePopover}
                        disabled={isActionDisabled}
                        className={`inline-flex items-center gap-1 text-xs font-medium border rounded px-2.5 py-1.5 transition-colors disabled:opacity-50 ${
                          scheduleOpen || selected.scheduledFor
                            ? 'text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50'
                            : 'text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                        }`}
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        {selected.scheduledFor ? 'Reschedule' : 'Schedule'}
                      </button>

                      {scheduleOpen && (
                        <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-2 w-[calc(100vw-2rem)] sm:w-72 max-w-[18rem] rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-xl p-3.5 z-30">
                          <div className="flex items-center justify-between mb-2.5">
                            <span className="text-xs font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-blue-600" />
                              Schedule send
                            </span>
                            <button
                              type="button"
                              onClick={() => setScheduleOpen(false)}
                              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-0.5 rounded"
                              aria-label="Close schedule popover"
                            >
                              <XIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Quick presets */}
                          <div className="space-y-1 mb-3">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                              Quick presets
                            </p>
                            {getSchedulePresets().map((preset) => {
                              const presetDate = preset.getDate()
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  disabled={scheduling}
                                  onClick={() => submitSchedule(presetDate)}
                                  className="w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-lg text-gray-700 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-300 transition-colors disabled:opacity-50"
                                >
                                  <span className="font-medium">{preset.label}</span>
                                  <span className="text-[10px] text-gray-400">
                                    {presetDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                                  </span>
                                </button>
                              )
                            })}
                          </div>

                          {/* Custom datetime-local */}
                          <form onSubmit={handleCustomScheduleSubmit} className="pt-2.5 border-t border-gray-100 dark:border-gray-800 space-y-2">
                            <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                              Custom date &amp; time
                            </label>
                            <input
                              type="datetime-local"
                              value={scheduleValue}
                              min={toDatetimeLocalValue(new Date())}
                              onChange={(e) => {
                                setScheduleValue(e.target.value)
                                setScheduleError(null)
                              }}
                              className="w-full px-2.5 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                            {scheduleError && (
                              <p className="text-[11px] text-red-600 dark:text-red-400">{scheduleError}</p>
                            )}
                            <div className="flex items-center gap-2 pt-1">
                              {selected.scheduledFor && (
                                <button
                                  type="button"
                                  disabled={scheduling}
                                  onClick={() => submitSchedule(null)}
                                  className="px-2.5 py-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
                                >
                                  Clear
                                </button>
                              )}
                              <button
                                type="submit"
                                disabled={scheduling || !scheduleValue}
                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
                              >
                                {scheduling && <Loader2 className="w-3 h-3 animate-spin" />}
                                Schedule
                              </button>
                            </div>
                          </form>
                        </div>
                      )}
                    </div>

                    <button
                      onClick={reject}
                      disabled={isActionDisabled}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-700 border border-red-200 dark:border-red-800 rounded px-2.5 py-1.5 hover:bg-red-50 dark:hover:bg-red-950 disabled:opacity-50"
                    >
                      <XIcon className="w-3.5 h-3.5" /> Reject
                    </button>
                    <button
                      onClick={approve}
                      disabled={isActionDisabled}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded px-3 py-1.5 disabled:opacity-50"
                    >
                      {acting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Approve &amp; send
                    </button>
                  </div>
                </div>

                {selected.channel === 'email' && (
                  <div className="px-4 md:px-6 py-3 border-b border-gray-100 dark:border-gray-800">
                    <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={editingSubject}
                      onChange={(e) => setEditingSubject(e.target.value)}
                      onBlur={persistEdits}
                      className="w-full px-2 py-1 text-sm border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                )}

                <div className="flex-1 px-4 md:px-6 py-4 flex flex-col">
                  <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
                    Body
                  </label>
                  <textarea
                    ref={bodyRef}
                    value={editingBody}
                    onChange={(e) => setEditingBody(e.target.value)}
                    onBlur={persistEdits}
                    className="flex-1 min-h-[200px] w-full px-3 py-2 text-sm font-sans border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                  />
                  {error && (
                    <p className="mt-2 text-xs text-red-600 dark:text-red-400 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5" /> {error}
                    </p>
                  )}
                  <p className="mt-2 text-[10px] text-gray-400">
                    Edits save automatically when you click out of the field.
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      <HelpPanel
        title="Outreach Queue"
        description="AI-drafted and manual outreach messages staged for human review before sending across Email and LinkedIn."
        sections={[
          {
            title: 'Why a queue?',
            content: 'AI auto-drafts, manual sequence steps, and drafts sent from the AI Agent land here so you can verify recipient context, tweak copy, and approve every message before it goes out.',
            example: 'An inbound reply triggers an AI auto-draft, or you send a generated email from the AI Agent → it appears in Pending for a quick human check before delivery.',
            tip: 'Use the channel filter to review Email and LinkedIn drafts separately.',
          },
          {
            title: 'Approve, undo & schedule',
            content: 'Clicking Approve & send (or pressing a) gives you a 5-second Undo window before the message is dispatched. You can also schedule drafts using quick presets or a custom date and time.',
            example: 'Spotted a typo right after hitting Approve & send? Click Undo in the toast within 5 seconds to pull the draft right back into your queue.',
          },
          {
            title: 'Inline editing',
            content: 'Click into the Subject or Body field to personalize the message. Changes save automatically when you click out of the field and tag the draft as edited.',
            example: 'Add a quick note referencing the prospect’s recent company announcement before approving.',
          },
          {
            title: 'Keyboard shortcuts',
            content: 'Review your queue rapidly without touching the mouse: j / k (or arrow keys) move between drafts, e focuses the editor, a approves & sends, and r rejects.',
            tip: 'Shortcuts pause automatically while your cursor is inside a text input or textarea.',
          },
        ]}
      />
    </div>
  )
}
