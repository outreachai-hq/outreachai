'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import {
  ArrowLeft, Search, SlidersHorizontal, Plus, Sparkles,
  ChevronDown, ExternalLink, CheckCircle2, XCircle, HelpCircle, X, Phone, Globe, Send, Loader2, Pencil,
  Trash2, Mail, MessageCircle, Download,
} from 'lucide-react'
import { downloadLeadListCsv } from '@/lib/downloadLeadListCsv'
import { ActivityTimeline, type ActivityRow } from '@/components/ActivityTimeline'
import { CustomFieldsPanel } from '@/components/CustomFieldsPanel'
import { BulkLinkedInModal } from '@/components/BulkLinkedInModal'
import { LinkedInAutopilotBanner } from '@/components/LinkedInAutopilotBanner'
import { useToast } from '@/components/ToastProvider'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import {
  type AutopilotBatchState,
  loadAutopilotBatchFromSession,
  ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
  startOneClickLinkedInAutopilot,
} from '@/lib/linkedinAutopilotClient'

interface Lead {
  id: string
  firstName: string
  lastName: string | null
  email: string | null
  phone?: string | null
  company: string | null
  linkedinUrl: string | null
  headline: string | null
  aiOpener: string | null
  status: string
  createdAt: string
  customFields?: Record<string, unknown>
  aiColumnRuns?: Record<string, { status?: string; lastRunAt?: string; error?: string | null }>
}

function getEnrichmentMeta(lead: Lead): { emails: string[]; phones: string[]; websiteUrl: string | null } {
  const raw = lead.customFields?._enrichment
  const meta = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  const extraEmails = Array.isArray(meta?.emails) ? (meta.emails as string[]) : []
  const extraPhones = Array.isArray(meta?.phones) ? (meta.phones as string[]) : []

  const emails = Array.from(new Set([...(lead.email ? [lead.email] : []), ...extraEmails].filter(Boolean)))
  const phones = Array.from(new Set([...(lead.phone ? [lead.phone] : []), ...extraPhones].filter(Boolean)))
  const websiteUrl = typeof meta?.websiteUrl === 'string' ? meta.websiteUrl : null

  return { emails, phones, websiteUrl }
}

interface LeadList {
  id: string
  name: string
  leads: Lead[]
}

// dot colors for the small status dot in the badge
const STATUS_DOT: Record<string, string> = {
  pending: 'bg-slate-400', in_progress: 'bg-blue-500',
  completed: 'bg-green-500', replied: 'bg-purple-500', bounced: 'bg-red-500',
}
const STATUS_CHIP: Record<string, string> = {
  pending: 'chip chip-pending', in_progress: 'chip chip-sent',
  completed: 'chip chip-replied', replied: 'chip chip-purple', bounced: 'chip chip-bounced',
}
// Legacy alias kept for existing JSX that destructures { bg, text, dot }
const STATUS_STYLES: Record<string, { bg: string; text: string; dot: string }> = {
  pending:     { bg: 'chip-pending',  text: '', dot: STATUS_DOT.pending },
  in_progress: { bg: 'chip-sent',     text: '', dot: STATUS_DOT.in_progress },
  completed:   { bg: 'chip-replied',  text: '', dot: STATUS_DOT.completed },
  replied:     { bg: 'chip-purple',   text: '', dot: STATUS_DOT.replied },
  bounced:     { bg: 'chip-bounced',  text: '', dot: STATUS_DOT.bounced },
}

function getAvatarColor(name: string): string {
  const colors = [
    '#3B82F6', '#8B5CF6', '#10B981', '#F59E0B',
    '#EC4899', '#14B8A6', '#6366F1', '#EF4444',
  ]
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash)
  return colors[Math.abs(hash) % colors.length]
}

function LeadAvatar({ name }: { name: string }) {
  const initials = name
    .split(' ')
    .map((p) => p[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 2)
  const color = getAvatarColor(name)
  return (
    <div
      className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-white text-xs font-bold"
      style={{ backgroundColor: color }}
    >
      {initials}
    </div>
  )
}

export default function LeadListDetailPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const params = useParams()
  const id = params.id as string

  const [list, setList] = useState<LeadList | null>(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [emailFilter, setEmailFilter] = useState<'all' | 'has_email' | 'no_email'>('all')
  const [phoneFilter, setPhoneFilter] = useState<'all' | 'has_phone' | 'no_phone'>('all')
  const [enriching, setEnriching] = useState(false)
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set())
  const [bulkModalOpen, setBulkModalOpen] = useState(false)
  const [oneClickSending, setOneClickSending] = useState(false)
  const [autopilotBatch, setAutopilotBatch] = useState<AutopilotBatchState | null>(null)
  const { toast } = useToast()
  const confirm = useConfirm()
  const [downloading, setDownloading] = useState(false)

  const handleDownloadCsv = async () => {
    setDownloading(true)
    try {
      await downloadLeadListCsv(id)
      toast({ title: 'CSV downloaded', variant: 'success' })
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : 'Download failed', variant: 'error' })
    } finally {
      setDownloading(false)
    }
  }

  useEffect(() => {
    setAutopilotBatch(loadAutopilotBatchFromSession())
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      if (sp.get('import') === '1') {
        router.replace(`/leads/${id}/import`)
      }
    }
  }, [id, router])

  // Email verification per-lead
  const [verifying, setVerifying] = useState<Record<string, boolean>>({})
  const [verifyResults, setVerifyResults] = useState<Record<string, { status: 'valid' | 'invalid' | 'unknown'; score: number }>>({})
  const [verifyErrors, setVerifyErrors] = useState<Record<string, string>>({})

  // Per-lead Activity drawer (Plan 4)
  const [activeLeadId, setActiveLeadId] = useState<string | null>(null)
  const [activities, setActivities] = useState<ActivityRow[]>([])
  const [activitiesLoading, setActivitiesLoading] = useState(false)

  // Lead editing
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ firstName: '', lastName: '', email: '', phone: '', company: '', linkedinUrl: '', headline: '' })
  const [editSaving, setEditSaving] = useState(false)

  const loadActivities = useCallback(async (leadId: string) => {
    setActivitiesLoading(true)
    try {
      const res = await fetch(`/api/leads/${leadId}/activities`)
      if (res.ok) {
        const d = await res.json()
        setActivities(d.activities ?? [])
      } else {
        setActivities([])
      }
    } finally {
      setActivitiesLoading(false)
    }
  }, [])

  async function saveLead() {
    if (!activeLeadId) return
    setEditSaving(true)
    const res = await fetch(`/api/lead-lists/${id}/leads/${activeLeadId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: editForm.firstName || undefined,
        lastName: editForm.lastName || undefined,
        email: editForm.email || undefined,
        phone: editForm.phone || undefined,
        company: editForm.company || undefined,
        linkedinUrl: editForm.linkedinUrl || undefined,
        headline: editForm.headline || undefined,
      }),
    })
    if (res.ok) {
      fetchList()
      setEditingLeadId(null)
    }
    setEditSaving(false)
  }

  useEffect(() => {
    if (!activeLeadId) { setActivities([]); return }
    const lead = list?.leads.find(l => l.id === activeLeadId)
    if (lead) {
      setEditForm({
        firstName: lead.firstName,
        lastName: lead.lastName ?? '',
        email: lead.email ?? '',
        phone: lead.phone ?? '',
        company: lead.company ?? '',
        linkedinUrl: lead.linkedinUrl ?? '',
        headline: lead.headline ?? '',
      })
      setEditingLeadId(null)
    }
    loadActivities(activeLeadId)
  }, [activeLeadId, loadActivities, list?.leads])

  async function addNote(body: string) {
    if (!activeLeadId) return
    const res = await fetch(`/api/leads/${activeLeadId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    })
    if (res.ok) await loadActivities(activeLeadId)
  }

  async function verifyEmail(leadId: string, email: string) {
    setVerifying(prev => ({ ...prev, [leadId]: true }))
    setVerifyErrors(prev => ({ ...prev, [leadId]: '' }))
    const res = await fetch('/api/enrichment/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    if (res.ok) {
      const data = await res.json()
      setVerifyResults(prev => ({ ...prev, [leadId]: data }))
    } else {
      const data = await res.json().catch(() => ({}))
      setVerifyErrors(prev => ({ ...prev, [leadId]: data.error ?? 'Verification failed' }))
    }
    setVerifying(prev => ({ ...prev, [leadId]: false }))
  }

  const fetchList = useCallback(async () => {
    setLoading(true)
    const res = await fetch(`/api/lead-lists/${id}`)
    if (res.ok) setList(await res.json())
    else router.replace('/leads')
    setLoading(false)
  }, [id, router])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    if (status === 'authenticated') {
      const t = setTimeout(() => fetchList(), 0)
      return () => clearTimeout(t)
    }
  }, [status, fetchList, router])

  async function enrichWithAI() {
    setEnriching(true)
    try {
      const res = await fetch(`/api/lead-lists/${id}/enrich`, { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: data.error || 'Enrichment failed', variant: 'error' })
      } else {
        toast({
          title: data.enriched > 0 ? `Enriched ${data.enriched} leads` : (data.message || 'Enrichment complete'),
          variant: 'success',
        })
        fetchList()
      }
    } catch {
      toast({ title: 'Enrichment failed', variant: 'error' })
    } finally {
      setEnriching(false)
    }
  }

  async function deleteLead(leadId: string, leadName?: string) {
    const ok = await confirm({
      title: 'Delete lead?',
      description: `Remove ${leadName || 'this lead'} from the list? This cannot be undone.`,
      confirmLabel: 'Delete',
      variant: 'danger',
    })
    if (!ok) return
    const res = await fetch(`/api/lead-lists/${id}/leads/${leadId}`, { method: 'DELETE' })
    if (res.ok) {
      setList((prev) => prev ? { ...prev, leads: prev.leads.filter((l) => l.id !== leadId) } : prev)
      setSelectedLeadIds((prev) => {
        const next = new Set(prev)
        next.delete(leadId)
        return next
      })
      if (activeLeadId === leadId) setActiveLeadId(null)
      toast({ title: 'Lead deleted', variant: 'success' })
    } else {
      const data = await res.json().catch(() => ({}))
      toast({ title: data.error || 'Failed to delete lead', variant: 'error' })
    }
  }

  async function handleOneClickAutoSend() {
    if (!list || oneClickSending) return
    const targets = selectedLeadIds.size > 0
      ? list.leads.filter((l) => selectedLeadIds.has(l.id))
      : list.leads
    if (targets.length === 0) return

    setOneClickSending(true)
    try {
      const batch = await startOneClickLinkedInAutopilot({
        leadIds: targets.map((l) => l.id),
        actionType: 'connection_request',
        messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
      })
      setAutopilotBatch(batch)
      fetchList()
      toast({
        title: batch.extensionStarted
          ? `Sending connection requests to ${batch.queuedItems.length} leads automatically!`
          : `Opened ${batch.queuedItems[0]?.name || 'Lead #1'} on LinkedIn!`,
        description: batch.extensionStarted
          ? 'Your LinkedIn tab is sending each connection request with a personal note, hands-free.'
          : 'Connection note copied — click Connect → Add a note on LinkedIn and press Ctrl+V, or click Next Lead in the bar below.',
        variant: 'success',
      })
    } catch (err) {
      toast({
        title: 'Could not start LinkedIn Auto-Send',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      })
    } finally {
      setOneClickSending(false)
    }
  }

  if (status === 'loading' || loading) {
    return <div className="p-4 md:p-8 text-center text-gray-400 text-sm">Loading lead list…</div>
  }
  if (!list) return null

  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (emailFilter !== 'all' ? 1 : 0) +
    (phoneFilter !== 'all' ? 1 : 0)

  const filteredLeads = list.leads.filter((l) => {
    const meta = getEnrichmentMeta(l)
    if (statusFilter !== 'all' && l.status !== statusFilter) return false
    if (emailFilter === 'has_email' && meta.emails.length === 0) return false
    if (emailFilter === 'no_email' && meta.emails.length > 0) return false
    if (phoneFilter === 'has_phone' && meta.phones.length === 0) return false
    if (phoneFilter === 'no_phone' && meta.phones.length > 0) return false

    if (!search) return true
    const q = search.toLowerCase()
    return (
      l.firstName.toLowerCase().includes(q) ||
      (l.lastName ?? '').toLowerCase().includes(q) ||
      meta.emails.some(em => em.toLowerCase().includes(q)) ||
      meta.phones.some(ph => ph.toLowerCase().includes(q)) ||
      (l.company ?? '').toLowerCase().includes(q)
    )
  })

  return (
    <div className="flex flex-col h-[100dvh] bg-white dark:bg-gray-900">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 sm:px-6 py-3 sm:py-4 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
        <Link
          href="/leads"
          className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors flex-shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-bold text-gray-900 dark:text-white truncate">{list.name}</h1>
          <p className="text-xs text-gray-500 dark:text-gray-400">{list.leads.length} leads</p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-2 px-4 sm:px-6 py-3 border-b border-gray-100 dark:border-gray-800 flex-shrink-0 flex-wrap">
        {/* Search */}
        <div className="relative w-full sm:w-auto sm:min-w-[200px] sm:max-w-xs sm:flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search leads…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent bg-gray-50 dark:bg-gray-800 dark:text-white dark:placeholder-gray-500"
          />
        </div>

        {/* Filters */}
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border rounded-lg transition-colors ${
            showFilters || activeFilterCount > 0
              ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800'
              : 'text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          Filters
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-blue-600 text-white">
              {activeFilterCount}
            </span>
          )}
        </button>

        {/* Create AI Columns */}
        <Link
          href="/settings#custom-fields"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
        >
          <Sparkles className="w-4 h-4 text-purple-500" />
          Create AI Columns
          <ChevronDown className="w-3.5 h-3.5" />
        </Link>

        <div className="hidden sm:block flex-1" />

        {/* Add leads */}
        <Link
          href={`/leads/${id}/import`}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add leads
          <ChevronDown className="w-3.5 h-3.5" />
        </Link>

        {/* Download CSV */}
        {list.leads.length > 0 && (
          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={downloading}
            title="Download all leads in this list as a CSV file"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-60 transition-colors"
          >
            {downloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Download CSV
          </button>
        )}

        {/* 1-Click Bulk LinkedIn Auto-DM */}
        {list.leads.length > 0 && (
          <>
            <button
              type="button"
              onClick={handleOneClickAutoSend}
              disabled={oneClickSending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors shadow-sm"
            >
              {oneClickSending ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Launching…
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  {selectedLeadIds.size > 0
                    ? `⚡ 1-Click Send Connection Requests (${selectedLeadIds.size})`
                    : `⚡ 1-Click Send Connection Requests (${list.leads.length})`}
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setBulkModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              title="Customize message template"
            >
              <Pencil className="w-3.5 h-3.5" />
              Customize Msg
            </button>
          </>
        )}

        {/* Enrich */}
        <button
          onClick={enrichWithAI}
          disabled={enriching}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 dark:bg-purple-900/30 dark:hover:bg-purple-900/50 dark:text-purple-300 dark:border-purple-800 rounded-lg transition-colors disabled:opacity-60"
        >
          <Sparkles className="w-4 h-4" />
          {enriching ? 'Enriching…' : 'Enrich leads'}
          {!enriching && <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Filter Bar */}
      {showFilters && (
        <div className="flex flex-wrap items-center gap-3 px-4 sm:px-6 py-2.5 bg-gray-50 dark:bg-gray-800/60 border-b border-gray-100 dark:border-gray-800 flex-shrink-0">
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-medium text-gray-500 dark:text-gray-400">Status:</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border border-gray-200 dark:border-gray-700 rounded-md px-2.5 py-1.5 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="replied">Replied</option>
              <option value="completed">Completed</option>
              <option value="bounced">Bounced</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-medium text-gray-500 dark:text-gray-400">Email:</label>
            <select
              value={emailFilter}
              onChange={(e) => setEmailFilter(e.target.value as 'all' | 'has_email' | 'no_email')}
              className="text-xs border border-gray-200 dark:border-gray-700 rounded-md px-2.5 py-1.5 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All</option>
              <option value="has_email">Has Email</option>
              <option value="no_email">Missing Email</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-xs font-medium text-gray-500 dark:text-gray-400">Phone:</label>
            <select
              value={phoneFilter}
              onChange={(e) => setPhoneFilter(e.target.value as 'all' | 'has_phone' | 'no_phone')}
              className="text-xs border border-gray-200 dark:border-gray-700 rounded-md px-2.5 py-1.5 bg-white dark:bg-gray-900 text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All</option>
              <option value="has_phone">Has Phone</option>
              <option value="no_phone">Missing Phone</option>
            </select>
          </div>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all')
                setEmailFilter('all')
                setPhoneFilter('all')
              }}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {autopilotBatch && (
        <div className="px-4 sm:px-6 py-2.5 border-b border-gray-100 dark:border-gray-800 flex-shrink-0">
          <LinkedInAutopilotBanner
            batch={autopilotBatch}
            onBatchChange={setAutopilotBatch}
            onComplete={() => fetchList()}
          />
        </div>
      )}

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {filteredLeads.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <div className="w-16 h-16 rounded-full bg-gray-100 dark:bg-gray-700 flex items-center justify-center mb-4">
              <span className="text-2xl font-bold text-gray-400">?</span>
            </div>
            <p className="text-base font-semibold text-gray-700 dark:text-gray-300 mb-1">
              {list.leads.length === 0 ? "You don't have any leads" : 'No leads match your search.'}
            </p>
            {list.leads.length === 0 && (
              <Link
                href={`/leads/${id}/import`}
                className="mt-3 inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                Import new leads
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="sticky top-0 bg-white dark:bg-gray-900 z-10">
              <tr className="border-b border-gray-100 dark:border-gray-800">
                <th className="w-10 px-4 py-3 text-left">
                  <input
                    type="checkbox"
                    checked={filteredLeads.length > 0 && filteredLeads.every((l) => selectedLeadIds.has(l.id))}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedLeadIds(new Set(filteredLeads.map((l) => l.id)))
                      } else {
                        setSelectedLeadIds(new Set())
                      }
                    }}
                    className="rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                    aria-label="Select all leads"
                  />
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Name
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Email
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Phone
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Company
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  LinkedIn
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Status
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  AI Opener
                </th>
                <th className="w-12 px-4 py-3 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredLeads.map((lead) => {
                const fullName = `${lead.firstName} ${lead.lastName ?? ''}`.trim()
                const s = STATUS_STYLES[lead.status] ?? STATUS_STYLES.pending
                const meta = getEnrichmentMeta(lead)
                const primaryEmail = meta.emails[0] ?? null
                const extraEmails = meta.emails.slice(1)
                const primaryPhone = meta.phones[0] ?? null
                const extraPhones = meta.phones.slice(1)
                const waDigits = primaryPhone ? primaryPhone.replace(/\D/g, '') : ''
                return (
                  <tr key={lead.id} className="border-b border-gray-50 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors group">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedLeadIds.has(lead.id)}
                        onChange={(e) => {
                          setSelectedLeadIds((prev) => {
                            const next = new Set(prev)
                            if (e.target.checked) next.add(lead.id)
                            else next.delete(lead.id)
                            return next
                          })
                        }}
                        className="rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                        aria-label={`Select ${fullName}`}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <LeadAvatar name={fullName} />
                        <div>
                          <button
                            type="button"
                            onClick={() => setActiveLeadId(lead.id)}
                            className="font-medium text-gray-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer text-left"
                          >
                            {fullName}
                          </button>
                          {lead.headline && (
                            <p className="text-xs text-gray-400 truncate max-w-[180px]">{lead.headline}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {primaryEmail ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <a
                              href={`mailto:${primaryEmail}`}
                              className="truncate max-w-[170px] hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                              title={meta.emails.join('\n')}
                            >
                              {primaryEmail}
                            </a>
                            {extraEmails.length > 0 && (
                              <span
                                title={extraEmails.join('\n')}
                                className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 flex-shrink-0 cursor-help"
                              >
                                +{extraEmails.length}
                              </span>
                            )}
                            {verifyResults[lead.id] ? (
                              verifyResults[lead.id].status === 'valid' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-green-500 flex-shrink-0" aria-label="Valid" />
                              ) : verifyResults[lead.id].status === 'invalid' ? (
                                <XCircle className="w-3.5 h-3.5 text-red-500 flex-shrink-0" aria-label="Invalid" />
                              ) : (
                                <HelpCircle className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" aria-label="Unknown" />
                              )
                            ) : verifyErrors[lead.id] ? (
                              <span title={verifyErrors[lead.id]} className="flex-shrink-0"><XCircle className="w-3.5 h-3.5 text-red-400" aria-label={verifyErrors[lead.id]} /></span>
                            ) : (
                              <button
                                onClick={() => verifyEmail(lead.id, primaryEmail)}
                                disabled={verifying[lead.id]}
                                className="text-[10px] text-teal-600 hover:text-teal-700 font-medium opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-50 flex-shrink-0"
                              >
                                {verifying[lead.id] ? '…' : 'Verify'}
                              </button>
                            )}
                          </div>
                          {extraEmails.length > 0 && (
                            <p className="text-[11px] text-gray-400 truncate max-w-[200px]" title={extraEmails.join(', ')}>
                              {extraEmails.join(', ')}
                            </p>
                          )}
                        </div>
                      ) : '—'}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">
                      {primaryPhone ? (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <a
                            href={`tel:${primaryPhone}`}
                            className="inline-flex items-center gap-1 font-mono text-xs whitespace-nowrap hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                            title={`Call ${primaryPhone}`}
                          >
                            <Phone className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" />
                            {primaryPhone}
                          </a>
                          <Link
                            href={`/calls?phone=${encodeURIComponent(primaryPhone)}&name=${encodeURIComponent(fullName)}&leadId=${lead.id}`}
                            className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                            title="Log or schedule call"
                          >
                            Call
                          </Link>
                          {waDigits && (
                            <a
                              href={`https://wa.me/${waDigits}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                              title="Message on WhatsApp"
                            >
                              <MessageCircle className="w-2.5 h-2.5" />
                              WA
                            </a>
                          )}
                          {extraPhones.length > 0 && (
                            <span
                              title={extraPhones.join('\n')}
                              className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300 cursor-help"
                            >
                              +{extraPhones.length}
                            </span>
                          )}
                        </div>
                      ) : '—'}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-400">{lead.company ?? '—'}</td>
                    <td className="px-4 py-3">
                      {lead.linkedinUrl ? (
                        <a
                          href={lead.linkedinUrl.startsWith('http') ? lead.linkedinUrl : `https://${lead.linkedinUrl}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 dark:text-blue-400 text-xs font-medium"
                        >
                          View <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-gray-300 dark:text-gray-600 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`chip ${s.bg} inline-flex items-center gap-1`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
                        {lead.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 max-w-[220px]">
                      {lead.aiOpener ? (
                        <p className="text-xs text-gray-600 dark:text-gray-400 truncate" title={lead.aiOpener}>
                          {lead.aiOpener}
                        </p>
                      ) : (
                        <span className="text-xs text-gray-300 dark:text-gray-600 italic">Not enriched</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => deleteLead(lead.id, fullName)}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                        title={`Delete ${fullName}`}
                        aria-label={`Delete ${fullName}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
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

      {/* Footer row count */}
      {filteredLeads.length > 0 && (
        <div className="px-4 sm:px-6 py-2 border-t border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 flex-shrink-0">
          <p className="text-xs text-gray-400">
            1 – {filteredLeads.length} of {filteredLeads.length}
          </p>
        </div>
      )}

      {/* Per-lead Activity drawer */}
      {activeLeadId && (() => {
        const lead = list.leads.find((l) => l.id === activeLeadId)
        const fullName = lead ? `${lead.firstName} ${lead.lastName ?? ''}`.trim() : ''
        return (
          <>
            <div
              onClick={() => setActiveLeadId(null)}
              className="fixed inset-0 bg-black/30 z-30"
            />
            <aside className="fixed top-0 right-0 h-full w-full sm:w-[460px] bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-700 z-40 flex flex-col shadow-xl">
              <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-gray-900 dark:text-white truncate">{fullName || 'Lead'}</h2>
                  <p className="text-xs text-gray-500 truncate">{lead?.email ?? lead?.headline ?? 'Activity timeline'}</p>
                </div>
                <div className="flex items-center gap-1">
                  {lead && (
                    <button
                      type="button"
                      onClick={() => deleteLead(lead.id, fullName)}
                      className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                      title="Delete lead"
                      aria-label="Delete lead"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={() => setActiveLeadId(null)}
                    className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {lead && (
                  <>
                    {/* Lead Details Edit Form */}
                    <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-gray-600 dark:text-gray-300 uppercase tracking-wide">Details</h3>
                        {editingLeadId === lead.id ? (
                          <button
                            onClick={() => setEditingLeadId(null)}
                            className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300"
                          >
                            Cancel
                          </button>
                        ) : (
                          <button
                            onClick={() => setEditingLeadId(lead.id)}
                            className="text-xs text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 font-medium"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                      {editingLeadId === lead.id ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              placeholder="First name"
                              value={editForm.firstName}
                              onChange={(e) => setEditForm(f => ({ ...f, firstName: e.target.value }))}
                              className="text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                            />
                            <input
                              type="text"
                              placeholder="Last name"
                              value={editForm.lastName}
                              onChange={(e) => setEditForm(f => ({ ...f, lastName: e.target.value }))}
                              className="text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                            />
                          </div>
                          <input
                            type="email"
                            placeholder="Email"
                            value={editForm.email}
                            onChange={(e) => setEditForm(f => ({ ...f, email: e.target.value }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                          />
                          <input
                            type="text"
                            placeholder="Phone"
                            value={editForm.phone}
                            onChange={(e) => setEditForm(f => ({ ...f, phone: e.target.value }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                          />
                          <input
                            type="text"
                            placeholder="Company"
                            value={editForm.company}
                            onChange={(e) => setEditForm(f => ({ ...f, company: e.target.value }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                          />
                          <input
                            type="url"
                            placeholder="LinkedIn URL"
                            value={editForm.linkedinUrl}
                            onChange={(e) => setEditForm(f => ({ ...f, linkedinUrl: e.target.value }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                          />
                          <input
                            type="text"
                            placeholder="Headline / Job Title"
                            value={editForm.headline}
                            onChange={(e) => setEditForm(f => ({ ...f, headline: e.target.value }))}
                            className="w-full text-xs px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                          />
                          <button
                            onClick={saveLead}
                            disabled={editSaving}
                            className="w-full text-xs px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-medium rounded-md transition-colors"
                          >
                            {editSaving ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      ) : (() => {
                        const meta = getEnrichmentMeta(lead)
                        return (
                          <dl className="space-y-2 text-xs">
                            <div>
                              <dt className="text-gray-500 dark:text-gray-400">
                                {meta.emails.length > 1 ? `Emails (${meta.emails.length})` : 'Email'}
                              </dt>
                              <dd className="text-gray-900 dark:text-white break-all space-y-1 mt-0.5">
                                {meta.emails.length > 0 ? meta.emails.map((em, i) => (
                                  <div key={em} className="flex items-center gap-1.5">
                                    <a href={`mailto:${em}`} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline">
                                      <Mail className="w-3 h-3 flex-shrink-0" />
                                      {em}
                                    </a>
                                    {i === 0 && meta.emails.length > 1 && (
                                      <span className="px-1 py-0.2 rounded text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">Primary</span>
                                    )}
                                  </div>
                                )) : '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-gray-500 dark:text-gray-400">
                                {meta.phones.length > 1 ? `Phones (${meta.phones.length})` : 'Phone'}
                              </dt>
                              <dd className="text-gray-900 dark:text-white space-y-1 mt-0.5 font-mono">
                                {meta.phones.length > 0 ? meta.phones.map((ph, i) => {
                                  const wa = ph.replace(/\D/g, '')
                                  return (
                                    <div key={ph} className="flex items-center gap-1.5 flex-wrap">
                                      <a href={`tel:${ph}`} className="text-blue-600 dark:text-blue-400 hover:underline">{ph}</a>
                                      <Link
                                        href={`/calls?phone=${encodeURIComponent(ph)}&name=${encodeURIComponent(fullName)}&leadId=${lead.id}`}
                                        className="font-sans px-1.5 py-0.5 rounded text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 hover:underline"
                                      >
                                        Call
                                      </Link>
                                      {wa && (
                                        <a
                                          href={`https://wa.me/${wa}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="font-sans px-1.5 py-0.5 rounded text-[10px] bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 hover:underline"
                                        >
                                          WhatsApp
                                        </a>
                                      )}
                                      {i === 0 && meta.phones.length > 1 && (
                                        <span className="px-1 py-0.2 rounded text-[10px] bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300 font-sans">Primary</span>
                                      )}
                                    </div>
                                  )
                                }) : <span className="font-sans">—</span>}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-gray-500 dark:text-gray-400">Company</dt>
                              <dd className="text-gray-900 dark:text-white">{lead.company || '—'}</dd>
                            </div>
                            <div>
                              <dt className="text-gray-500 dark:text-gray-400">Title</dt>
                              <dd className="text-gray-900 dark:text-white">{lead.headline || '—'}</dd>
                            </div>
                            {meta.websiteUrl && (
                              <div>
                                <dt className="text-gray-500 dark:text-gray-400">Website</dt>
                                <dd>
                                  <a
                                    href={meta.websiteUrl.startsWith('http') ? meta.websiteUrl : `https://${meta.websiteUrl}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 dark:text-blue-400 break-all"
                                  >
                                    <Globe className="w-3 h-3 flex-shrink-0" />
                                    {meta.websiteUrl}
                                  </a>
                                </dd>
                              </div>
                            )}
                            {lead.linkedinUrl && (
                              <div>
                                <dt className="text-gray-500 dark:text-gray-400">LinkedIn</dt>
                                <dd>
                                  <a
                                    href={lead.linkedinUrl.startsWith('http') ? lead.linkedinUrl : `https://${lead.linkedinUrl}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-blue-600 hover:text-blue-700 dark:text-blue-400 break-all"
                                  >
                                    {lead.linkedinUrl}
                                  </a>
                                </dd>
                              </div>
                            )}
                          </dl>
                        )
                      })()}
                    </div>

                    <CustomFieldsPanel
                      entity="lead"
                      entityId={lead.id}
                      patchUrl={`/api/lead-lists/${id}/leads/${lead.id}`}
                      initialValues={lead.customFields ?? {}}
                      initialAiRuns={(lead.aiColumnRuns ?? {}) as Parameters<typeof CustomFieldsPanel>[0]['initialAiRuns']}
                    />
                  </>
                )}
                {activitiesLoading ? (
                  <div className="py-12 text-center text-sm text-gray-400">Loading activity…</div>
                ) : (
                  <ActivityTimeline
                    activities={activities}
                    onAddNote={addNote}
                    emptyMessage="No activity yet — add a note or wait for the next email/LinkedIn step."
                  />
                )}
              </div>
            </aside>
          </>
        )
      })()}

      <BulkLinkedInModal
        open={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        leads={(selectedLeadIds.size > 0
          ? list.leads.filter((l) => selectedLeadIds.has(l.id))
          : list.leads
        ).map((l) => ({
          id: l.id,
          name: `${l.firstName} ${l.lastName ?? ''}`.trim(),
          company: l.company,
          headline: l.headline,
          linkedinUrl: l.linkedinUrl,
        }))}
        onAutopilotStarted={(batch) => setAutopilotBatch(batch)}
        onQueued={() => fetchList()}
      />
    </div>
  )
}
