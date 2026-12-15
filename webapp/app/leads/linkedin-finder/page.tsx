'use client'

import { useState, useEffect, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Search, Loader2, UserSearch, Flame, ThermometerSun, Snowflake,
  ArrowLeft, ExternalLink, ChevronDown, Zap, Mail, Phone, CheckCircle2, Trash2, Globe, Send, Pencil, MessageCircle,
} from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useToast } from '@/components/ToastProvider'
import { BulkLinkedInModal } from '@/components/BulkLinkedInModal'
import { LinkedInAutopilotBanner } from '@/components/LinkedInAutopilotBanner'
import {
  type AutopilotBatchState,
  loadAutopilotBatchFromSession,
  ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
  startOneClickLinkedInAutopilot,
} from '@/lib/linkedinAutopilotClient'
import { buildQueryShards } from '@/lib/prospectShards'
import { cn } from '@/lib/cn'

// ── Types ────────────────────────────────────────────────────────────

interface FoundLead {
  id: string
  name: string
  score: number
  tier: 'hot' | 'warm' | 'cold'
  headline: string | null
  company: string | null
  location: string | null
  about: string | null
  linkedinUrl?: string | null
  email?: string | null
  phone?: string | null
  websiteUrl?: string | null
  emailType?: 'personal' | 'work' | 'generic' | null
  isPredicted?: boolean
  enrichmentSource?: string | null
  allEmailsFound?: string[]
  allPhonesFound?: string[]
  enriching?: boolean
  enriched?: boolean
}

interface SearchStats {
  total: number
  saved: number
  duplicates: number
  hot: number
  warm: number
  cold: number
}

// Server caps one request at 100; 50 keeps each call well inside the 60s
// function budget (Exa ~5s + one batched DB write).
const BATCH_SIZE = 50
const MAX_TARGET = 500
// Stop early when this many shards in a row add nothing new.
const MAX_EMPTY_SHARDS = 3

interface SearchProgress {
  batch: number
  totalBatches: number
  saved: number
  target: number
  shard: string
}

interface SearchResponse {
  message: string
  leads: FoundLead[]
  stats: SearchStats
  listId: string
  listName: string
  error?: string
}

// ── Avatar Component ─────────────────────────────────────────────────

function LeadAvatar({ name }: { name: string }) {
  const initials = name
    .split(' ')
    .map(p => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase() || '?'
  return (
    <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300 flex items-center justify-center text-xs font-bold flex-shrink-0">
      {initials}
    </div>
  )
}

// ── Tier badge component ─────────────────────────────────────────────

function TierBadge({ tier }: { tier: 'hot' | 'warm' | 'cold' }) {
  if (tier === 'hot') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400 border border-red-200 dark:border-red-900/50">
        <Flame className="w-3 h-3 text-red-500" /> Hot
      </span>
    )
  }
  if (tier === 'warm') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-900/50">
        <ThermometerSun className="w-3 h-3 text-amber-500" /> Warm
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-400 border border-sky-200 dark:border-sky-900/50">
      <Snowflake className="w-3 h-3 text-sky-500" /> Cold
    </span>
  )
}

// ── Main Page ────────────────────────────────────────────────────────

export default function LinkedInFinderPage() {
  const { status } = useSession()
  const router = useRouter()
  const confirm = useConfirm()
  const { toast } = useToast()

  // Form state
  const [targetRole, setTargetRole] = useState('')
  const [targetRegion, setTargetRegion] = useState('')
  const [keywords, setKeywords] = useState('')
  const [source, setSource] = useState<'exa' | 'linkedin' | 'both'>('exa')
  const [limit, setLimit] = useState(10)

  // Results state
  const [loading, setLoading] = useState(false)
  const [results, setResults] = useState<SearchResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [enrichingAll, setEnrichingAll] = useState(false)
  const [progress, setProgress] = useState<SearchProgress | null>(null)
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set())
  const [bulkModalOpen, setBulkModalOpen] = useState(false)
  const [oneClickSending, setOneClickSending] = useState(false)
  const [autopilotBatch, setAutopilotBatch] = useState<AutopilotBatchState | null>(null)
  const stopRef = useRef(false)

  useEffect(() => {
    setAutopilotBatch(loadAutopilotBatchFromSession())
  }, [])

  // Restore saved Auto-Prospect leads when returning to this page
  useEffect(() => {
    if (status !== 'authenticated') return
    let active = true
    fetch('/api/leads/auto-prospect')
      .then(r => (r.ok ? r.json() : null))
      .then((data: SearchResponse | null) => {
        if (active && data && data.leads.length > 0) {
          setResults(data)
        }
      })
      .catch(() => { })
    return () => { active = false }
  }, [status])

  if (status === 'unauthenticated') {
    router.replace('/login')
    return null
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    const target = Math.min(MAX_TARGET, Math.max(1, Math.floor(limit) || 1))
    const targetKeywords = keywords.split(',').map(k => k.trim()).filter(Boolean)
    // Exa has no pagination, so each extra batch uses a different query shard
    // (city / role synonym / company angle) to reach new profiles.
    const shards = buildQueryShards(targetRole, targetRegion)
    const totalBatches = Math.min(shards.length, Math.ceil(target / BATCH_SIZE) + 4)

    stopRef.current = false
    setLoading(true)
    setError(null)
    setResults(null)

    let acc: SearchResponse | null = null
    let emptyStreak = 0

    try {
      for (let i = 0; i < totalBatches; i++) {
        const saved = acc?.stats.saved ?? 0
        if (stopRef.current || saved >= target) break
        setProgress({ batch: i + 1, totalBatches, saved, target, shard: shards[i] })

        const res = await fetch('/api/leads/auto-prospect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetRole,
            targetRegion,
            targetKeywords,
            source,
            limit: Math.min(BATCH_SIZE, target - saved),
            shard: shards[i],
          }),
        })
        const data: SearchResponse = await res.json().catch(() => ({ error: `Search failed (${res.status})` }) as SearchResponse)

        if (!res.ok) {
          // Keep whatever earlier batches saved; just report why we stopped.
          setError(acc
            ? `Stopped after ${acc.stats.saved} leads: ${data.error || `batch ${i + 1} failed (${res.status})`}`
            : data.error || `Search failed (${res.status})`)
          break
        }

        const prev: SearchResponse | null = acc
        const merged: SearchResponse = prev
          ? {
            ...data,
            leads: [...prev.leads, ...data.leads].sort((a, b) => b.score - a.score),
            stats: {
              total: prev.stats.total + data.stats.total,
              saved: prev.stats.saved + data.stats.saved,
              duplicates: prev.stats.duplicates + data.stats.duplicates,
              hot: prev.stats.hot + data.stats.hot,
              warm: prev.stats.warm + data.stats.warm,
              cold: prev.stats.cold + data.stats.cold,
            },
          }
          : data
        merged.message = `Found ${merged.stats.total} profiles across ${i + 1} ${i === 0 ? 'search' : 'searches'}, saved ${merged.stats.saved} new leads.`
        acc = merged
        setResults(merged)

        emptyStreak = data.stats.saved === 0 ? emptyStreak + 1 : 0
        if (emptyStreak >= MAX_EMPTY_SHARDS) break
      }

      if (acc && acc.stats.saved < target && !stopRef.current) {
        const finalAcc: SearchResponse = acc
        setResults({
          ...finalAcc,
          message: `${finalAcc.message} Search variations exhausted before reaching ${target} — try broader keywords or another region for more.`,
        })
      }
    } catch {
      setError(acc
        ? `Network error after ${acc.stats.saved} leads were saved.`
        : 'Network error — make sure the dev server is running.')
    } finally {
      setLoading(false)
      setProgress(null)
    }
  }

  async function handleEnrichSingleLead(leadId: string) {
    if (!results) return

    setResults(prev => {
      if (!prev) return null
      return {
        ...prev,
        leads: prev.leads.map(l => l.id === leadId ? { ...l, enriching: true } : l),
      }
    })

    try {
      const res = await fetch('/api/leads/enrich-free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadId }),
      })
      const data = await res.json()

      if (res.ok && data.success) {
        setResults(prev => {
          if (!prev) return null
          return {
            ...prev,
            leads: prev.leads.map(l =>
              l.id === leadId
                ? {
                  ...l,
                  email: data.lead.email,
                  phone: data.lead.phone,
                  websiteUrl: data.lead.enrichment?.websiteUrl ?? null,
                  emailType: data.lead.enrichment?.emailType ?? null,
                  isPredicted: data.lead.enrichment?.isPredicted ?? false,
                  enrichmentSource: data.lead.enrichment?.source ?? null,
                  allEmailsFound: data.lead.enrichment?.allEmailsFound ?? [],
                  allPhonesFound: data.lead.enrichment?.allPhonesFound ?? [],
                  enriching: false,
                  enriched: true,
                }
                : l
            ),
          }
        })
      } else {
        setResults(prev => {
          if (!prev) return null
          return {
            ...prev,
            leads: prev.leads.map(l => l.id === leadId ? { ...l, enriching: false, enriched: true } : l),
          }
        })
      }
    } catch {
      setResults(prev => {
        if (!prev) return null
        return {
          ...prev,
          leads: prev.leads.map(l => l.id === leadId ? { ...l, enriching: false } : l),
        }
      })
    }
  }

  async function handleEnrichAll() {
    if (!results || enrichingAll) return
    setEnrichingAll(true)

    for (const lead of results.leads) {
      if (!lead.email && !lead.enriched) {
        await handleEnrichSingleLead(lead.id)
      }
    }
    setEnrichingAll(false)
  }

  async function handleDeleteLead(leadId: string) {
    const ok = await confirm({
      title: 'Delete lead?',
      description: 'Are you sure you want to delete this lead?',
      confirmLabel: 'Delete',
      variant: 'danger',
    })
    if (!ok) return

    try {
      const res = await fetch(`/api/leads/${leadId}`, { method: 'DELETE' })
      if (res.ok) {
        toast({ title: 'Lead deleted', variant: 'success' })
        setResults(prev => {
          if (!prev) return null
          const target = prev.leads.find(l => l.id === leadId)
          return {
            ...prev,
            leads: prev.leads.filter(l => l.id !== leadId),
            stats: {
              ...prev.stats,
              saved: Math.max(0, prev.stats.saved - 1),
              hot: target?.tier === 'hot' ? Math.max(0, prev.stats.hot - 1) : prev.stats.hot,
              warm: target?.tier === 'warm' ? Math.max(0, prev.stats.warm - 1) : prev.stats.warm,
              cold: target?.tier === 'cold' ? Math.max(0, prev.stats.cold - 1) : prev.stats.cold,
            },
          }
        })
      }
    } catch (err) {
      console.error('Failed to delete lead:', err)
    }
  }

  async function handleOneClickAutoSend() {
    if (!results || oneClickSending) return
    const targets = selectedLeadIds.size > 0
      ? results.leads.filter((l) => selectedLeadIds.has(l.id))
      : results.leads
    if (targets.length === 0) return

    setOneClickSending(true)
    try {
      const batch = await startOneClickLinkedInAutopilot({
        leadIds: targets.map((l) => l.id),
        actionType: 'connection_request',
        messageTemplate: ONE_CLICK_DEFAULT_CONNECT_TEMPLATE,
      })
      setAutopilotBatch(batch)
      toast({
        title: batch.extensionStarted
          ? `Sending connection requests to ${batch.queuedItems.length} leads automatically!`
          : `Opened ${batch.queuedItems[0]?.name || 'Lead #1'} on LinkedIn!`,
        description: batch.extensionStarted
          ? 'Your LinkedIn tab is now sending each connection request with a personal note, hands-free.'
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

  return (
    <div className="p-4 md:p-8 w-full max-w-full">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <Link
          href="/leads"
          className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        >
          <ArrowLeft className="w-5 h-5 text-gray-500" />
        </Link>
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <UserSearch className="w-6 h-6 text-blue-600" />
            LinkedIn Lead Finder
          </h1>
          <p className="text-xs md:text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            Auto-prospect qualified leads from LinkedIn using AI search and live contact enrichment.
          </p>
        </div>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSearch} className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 sm:p-5 mb-6 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 mb-4">
          {/* Target Role */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
              Target Role <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={targetRole}
              onChange={e => setTargetRole(e.target.value)}
              placeholder="e.g. Founder, CTO, VP Sales"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Target Region */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
              Region
            </label>
            <input
              type="text"
              value={targetRegion}
              onChange={e => setTargetRegion(e.target.value)}
              placeholder="e.g. India, US, Mumbai"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Keywords */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
              Keywords <span className="text-gray-400 font-normal">(comma-separated)</span>
            </label>
            <input
              type="text"
              value={keywords}
              onChange={e => setKeywords(e.target.value)}
              placeholder="e.g. SaaS, Fintech, B2B"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Source & Limit combined */}
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">
                Source
              </label>
              <div className="relative">
                <select
                  value={source}
                  onChange={e => setSource(e.target.value as 'exa' | 'linkedin' | 'both')}
                  className="w-full appearance-none px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white pr-7"
                >
                  <option value="exa">Exa AI</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="both">Both</option>
                </select>
                <ChevronDown className="absolute right-2 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
            </div>
            <div className="w-24">
              <label
                className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                title={`Up to ${MAX_TARGET}. Large targets run as several ${BATCH_SIZE}-lead searches.`}
              >
                Leads (max {MAX_TARGET})
              </label>
              <input
                type="number"
                min={1}
                max={MAX_TARGET}
                value={limit}
                onChange={e => setLimit(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white text-center"
              />
            </div>
          </div>
        </div>

        {/* Action Row */}
        <div className="flex items-center justify-between pt-1 border-t border-gray-100 dark:border-gray-800">
          <p className="text-xs text-gray-400 hidden sm:block">
            {progress
              ? `Batch ${progress.batch}/${progress.totalBatches}${progress.shard ? ` · “${progress.shard}”` : ''} — ${progress.saved}/${progress.target} saved`
              : 'Leads are scored against your ICP criteria and automatically deduplicated.'}
          </p>
          {loading && (
            <button
              type="button"
              onClick={() => { stopRef.current = true }}
              className="inline-flex items-center justify-center gap-1.5 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 text-sm font-medium px-4 py-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ml-auto mr-2"
            >
              Stop
            </button>
          )}
          <button
            type="submit"
            disabled={loading || !targetRole}
            className={cn(
              'w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-5 py-2 rounded-lg transition-colors shadow-sm',
              !loading && 'ml-auto',
            )}
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {progress ? `Searching… ${progress.saved}/${progress.target}` : 'Searching Leads...'}
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                Find Leads
              </>
            )}
          </button>
        </div>
      </form>

      {/* Error */}
      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl p-4 mb-6">
          <p className="text-sm text-red-700 dark:text-red-400">❌ {error}</p>
        </div>
      )}

      {/* Results */}
      {results && (
        <div className="space-y-4">
          {/* Stats Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-3 text-center">
              <p className="text-xl font-bold text-gray-900 dark:text-white">{results.stats.total}</p>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-0.5">Found</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-3 text-center">
              <p className="text-xl font-bold text-emerald-600">{results.stats.saved}</p>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-0.5">Saved</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-red-200 dark:border-red-900/40 p-3 text-center">
              <p className="text-xl font-bold text-red-600">{results.stats.hot}</p>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-0.5">🔥 Hot</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-amber-200 dark:border-amber-900/40 p-3 text-center">
              <p className="text-xl font-bold text-amber-600">{results.stats.warm}</p>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-0.5">🌡️ Warm</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-3 text-center col-span-2 sm:col-span-1">
              <p className="text-xl font-bold text-gray-400">{results.stats.duplicates}</p>
              <p className="text-[11px] text-gray-500 uppercase tracking-wide mt-0.5">Duplicates</p>
            </div>
          </div>

          {/* Live 1-Click Autopilot Progress Banner */}
          <LinkedInAutopilotBanner
            batch={autopilotBatch}
            onBatchChange={setAutopilotBatch}
          />

          {/* Action Bar */}
          <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-300">
              ✅ {results.message}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOneClickAutoSend}
                disabled={oneClickSending || results.leads.length === 0}
                className="inline-flex items-center gap-1.5 text-xs font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white px-4 py-2 rounded-lg transition-colors shadow-sm"
              >
                {oneClickSending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Launching Auto-DM…
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" />
                    {selectedLeadIds.size > 0
                      ? `⚡ 1-Click Send Connection Requests (${selectedLeadIds.size})`
                      : `⚡ 1-Click Send Connection Requests (${results.leads.length})`}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setBulkModalOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-700 px-3 py-2 rounded-lg transition-colors"
                title="Edit message template before sending"
              >
                <Pencil className="w-3 h-3" />
                Customize Msg
              </button>
              <button
                onClick={handleEnrichAll}
                disabled={enrichingAll}
                className="inline-flex items-center gap-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg transition-colors disabled:opacity-60 shadow-sm"
              >
                {enrichingAll ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Enriching All...
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-yellow-300" />
                    Enrich All (Free)
                  </>
                )}
              </button>
              <Link
                href={`/leads/${results.listId}`}
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                View List <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {/* Leads Table */}
          {results.leads.length > 0 && (
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-800 sticky top-0">
                    <tr>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-10">
                        <input
                          type="checkbox"
                          checked={results.leads.length > 0 && results.leads.every((l) => selectedLeadIds.has(l.id))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedLeadIds(new Set(results.leads.map((l) => l.id)))
                            } else {
                              setSelectedLeadIds(new Set())
                            }
                          }}
                          className="rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                          aria-label="Select all leads"
                        />
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider min-w-[240px]">
                        Lead & Role
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider min-w-[130px]">
                        Location
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider min-w-[130px]">
                        ICP Fit
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider min-w-[200px]">
                        Contact (Email / Phone)
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-right min-w-[100px]">
                        Enrich
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800/70">
                    {results.leads.map((lead) => (
                      <tr key={lead.id} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/40 transition-colors">
                        {/* Select checkbox */}
                        <td className="px-4 py-3 text-xs text-gray-400 font-mono">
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
                            aria-label={`Select ${lead.name}`}
                          />
                        </td>

                        {/* Name + Headline + Company */}
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2.5">
                            <LeadAvatar name={lead.name} />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="font-semibold text-gray-900 dark:text-white leading-tight">
                                  {lead.name}
                                </p>
                                {lead.linkedinUrl && (
                                  <a
                                    href={lead.linkedinUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Open LinkedIn Profile"
                                    className="text-blue-600 hover:text-blue-700 dark:text-blue-400"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              {lead.headline && (
                                <p className="text-xs text-gray-600 dark:text-gray-300 mt-0.5 line-clamp-1" title={lead.headline}>
                                  {lead.headline}
                                </p>
                              )}
                              {lead.company && (
                                <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400 mt-0.5 flex items-center gap-1">
                                  🏢 {lead.company}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Location */}
                        <td className="px-4 py-3">
                          <span className="text-xs text-gray-600 dark:text-gray-300">
                            {lead.location || '—'}
                          </span>
                        </td>

                        {/* ICP Score & Tier combined */}
                        <td className="px-4 py-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-bold text-gray-800 dark:text-gray-200">
                                {lead.score}/100
                              </span>
                              <TierBadge tier={lead.tier} />
                            </div>
                            <div className="w-24 h-1.5 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${lead.score >= 70 ? 'bg-red-500' : lead.score >= 40 ? 'bg-amber-500' : 'bg-sky-500'
                                  }`}
                                style={{ width: `${lead.score}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        {/* Contact details */}
                        <td className="px-4 py-3">
                          {lead.email || lead.phone || lead.websiteUrl ? (
                            <div className="space-y-1">
                              {lead.email && (
                                <div className="flex items-center flex-wrap gap-1.5 text-xs text-gray-800 dark:text-gray-200">
                                  <Mail className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                                  <a
                                    href={`mailto:${lead.email}`}
                                    className="font-mono text-[11px] truncate max-w-[170px] hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                                    title={lead.allEmailsFound?.length ? lead.allEmailsFound.join(', ') : lead.email}
                                  >
                                    {lead.email}
                                  </a>
                                  {lead.isPredicted ? (
                                    <span
                                      title={`Pattern guessed (${lead.enrichmentSource || 'mx'})`}
                                      className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                    >
                                      Predicted
                                    </span>
                                  ) : lead.enrichmentSource ? (
                                    <span
                                      title={`Real fetched via ${lead.enrichmentSource}`}
                                      className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                    >
                                      Fetched
                                    </span>
                                  ) : null}
                                  {lead.emailType === 'personal' && (
                                    <span className="px-1.5 py-0.2 rounded text-[10px] font-medium bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                                      Personal
                                    </span>
                                  )}
                                  {lead.allEmailsFound && lead.allEmailsFound.length > 1 && (
                                    <span
                                      title={lead.allEmailsFound.join('\n')}
                                      className="text-[10px] text-gray-400 cursor-help"
                                    >
                                      +{lead.allEmailsFound.length - 1}
                                    </span>
                                  )}
                                </div>
                              )}
                              {lead.phone && (() => {
                                const waDigits = lead.phone.replace(/\D/g, '')
                                return (
                                  <div className="flex items-center flex-wrap gap-1.5 text-xs text-gray-800 dark:text-gray-200">
                                    <a
                                      href={`tel:${lead.phone}`}
                                      className="inline-flex items-center gap-1 font-mono text-[11px] hover:text-blue-600 dark:hover:text-blue-400 hover:underline"
                                      title={lead.allPhonesFound?.length ? lead.allPhonesFound.join(', ') : lead.phone}
                                    >
                                      <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                                      {lead.phone}
                                    </a>
                                    <Link
                                      href={`/calls?phone=${encodeURIComponent(lead.phone)}&name=${encodeURIComponent(lead.name)}&leadId=${lead.id}`}
                                      className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                                      title="Log or schedule call"
                                    >
                                      Call
                                    </Link>
                                    {waDigits && (
                                      <a
                                        href={`https://wa.me/${waDigits}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
                                        title="Message on WhatsApp"
                                      >
                                        <MessageCircle className="w-2.5 h-2.5" />
                                        WA
                                      </a>
                                    )}
                                    {lead.allPhonesFound && lead.allPhonesFound.length > 1 && (
                                      <span
                                        title={lead.allPhonesFound.join('\n')}
                                        className="text-[10px] text-gray-400 cursor-help"
                                      >
                                        +{lead.allPhonesFound.length - 1}
                                      </span>
                                    )}
                                  </div>
                                )
                              })()}
                              {lead.websiteUrl && (
                                <a
                                  href={lead.websiteUrl.startsWith('http') ? lead.websiteUrl : `https://${lead.websiteUrl}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-gray-500 hover:text-blue-500 truncate max-w-[200px]"
                                  title={lead.websiteUrl}
                                >
                                  <Globe className="w-3 h-3 flex-shrink-0" />
                                  {lead.websiteUrl.replace(/^https?:\/\/(www\.)?/, '')}
                                </a>
                              )}
                            </div>
                          ) : lead.enriched ? (
                            <span className="text-xs text-gray-400 italic">No contact found</span>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>

                        {/* Action: Enrich & Delete */}
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {lead.enriched ? (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Enriched
                              </span>
                            ) : (
                              <button
                                onClick={() => handleEnrichSingleLead(lead.id)}
                                disabled={lead.enriching}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 transition-colors disabled:opacity-50"
                              >
                                {lead.enriching ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    Enriching...
                                  </>
                                ) : (
                                  <>
                                    <Zap className="w-3 h-3 text-amber-500" />
                                    Enrich
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              onClick={() => handleDeleteLead(lead.id)}
                              title="Delete lead"
                              className="p-1 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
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
          )}
        </div>
      )}

      {/* Empty State */}
      {!results && !loading && !error && (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 py-16 px-4 text-center shadow-sm">
          <UserSearch className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
          <p className="text-sm font-medium text-gray-600 dark:text-gray-300">Enter your target criteria above and click &ldquo;Find Leads&rdquo;</p>
          <p className="text-xs text-gray-400 mt-1">Leads will be scored against your ICP and saved to your &ldquo;Auto-Prospect Leads&rdquo; list.</p>
        </div>
      )}

      <BulkLinkedInModal
        open={bulkModalOpen}
        onClose={() => setBulkModalOpen(false)}
        leads={
          results
            ? selectedLeadIds.size > 0
              ? results.leads.filter((l) => selectedLeadIds.has(l.id))
              : results.leads
            : []
        }
        onAutopilotStarted={(batch) => setAutopilotBatch(batch)}
        onQueued={() => {
          toast({
            title: 'LinkedIn outreach started!',
            description: 'Replies will sync into Inbox with AI meeting follow-ups.',
            variant: 'success',
          })
        }}
      />
    </div>
  )
}
