'use client'

import { useState } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Search, Loader2, UserSearch, Flame, ThermometerSun, Snowflake,
  ArrowLeft, ExternalLink, ChevronDown,
} from 'lucide-react'

// ── Types ────────────────────────────────────────────────────────────

interface FoundLead {
  id: string
  name: string
  score: number
  tier: 'hot' | 'warm' | 'cold'
}

interface SearchStats {
  total: number
  saved: number
  duplicates: number
  hot: number
  warm: number
  cold: number
}

interface SearchResponse {
  message: string
  leads: FoundLead[]
  stats: SearchStats
  listId: string
  listName: string
  error?: string
}

// ── Tier badge component ─────────────────────────────────────────────

function TierBadge({ tier }: { tier: 'hot' | 'warm' | 'cold' }) {
  if (tier === 'hot') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400">
        <Flame className="w-3 h-3" /> Hot
      </span>
    )
  }
  if (tier === 'warm') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">
        <ThermometerSun className="w-3 h-3" /> Warm
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
      <Snowflake className="w-3 h-3" /> Cold
    </span>
  )
}

// ── Score bar component ──────────────────────────────────────────────

function ScoreBar({ score }: { score: number }) {
  const color =
    score >= 70 ? 'bg-red-500' : score >= 40 ? 'bg-orange-500' : 'bg-blue-500'
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
        <div className={`h-full ${color} rounded-full transition-all duration-500`} style={{ width: `${score}%` }} />
      </div>
      <span className="text-xs font-semibold text-gray-600 dark:text-gray-400 w-8 text-right">
        {score}
      </span>
    </div>
  )
}

// ── Main Page ────────────────────────────────────────────────────────

export default function LinkedInFinderPage() {
  const { status } = useSession()
  const router = useRouter()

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

  if (status === 'unauthenticated') {
    router.replace('/login')
    return null
  }

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setResults(null)

    try {
      const res = await fetch('/api/leads/auto-prospect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetRole,
          targetRegion,
          targetKeywords: keywords.split(',').map(k => k.trim()).filter(Boolean),
          source,
          limit,
        }),
      })

      const data: SearchResponse = await res.json()

      if (!res.ok) {
        setError(data.error || `Search failed (${res.status})`)
        return
      }

      setResults(data)
    } catch (err) {
      setError('Network error — make sure the dev server is running.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="p-8 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center gap-3 mb-8">
        <Link
          href="/leads"
          className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        >
          <ArrowLeft className="w-5 h-5 text-gray-500" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <UserSearch className="w-6 h-6 text-blue-600" />
            LinkedIn Lead Finder
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
            Auto-prospect leads from LinkedIn using AI search. Leads are scored and saved to your list.
          </p>
        </div>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSearch} className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-6 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          {/* Target Role */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              Target Role <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={targetRole}
              onChange={e => setTargetRole(e.target.value)}
              placeholder="e.g. CTO, VP of Sales, Founder"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Target Region */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              Target Region
            </label>
            <input
              type="text"
              value={targetRegion}
              onChange={e => setTargetRegion(e.target.value)}
              placeholder="e.g. India, US, Mumbai"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Keywords */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              Keywords <span className="text-xs text-gray-400">(comma separated)</span>
            </label>
            <input
              type="text"
              value={keywords}
              onChange={e => setKeywords(e.target.value)}
              placeholder="e.g. AI, SaaS, startup, B2B"
              className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Source & Limit row */}
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Source
              </label>
              <div className="relative">
                <select
                  value={source}
                  onChange={e => setSource(e.target.value as 'exa' | 'linkedin' | 'both')}
                  className="w-full appearance-none px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white pr-8"
                >
                  <option value="exa">Exa AI Search</option>
                  <option value="linkedin">LinkedIn Direct</option>
                  <option value="both">Both</option>
                </select>
                <ChevronDown className="absolute right-2.5 top-3 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
            </div>
            <div className="w-24">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Limit
              </label>
              <input
                type="number"
                min={1}
                max={50}
                value={limit}
                onChange={e => setLimit(Number(e.target.value))}
                className="w-full px-3 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* Search Button */}
        <button
          type="submit"
          disabled={loading || !targetRole}
          className="w-full md:w-auto inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition-colors"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Searching LinkedIn...
            </>
          ) : (
            <>
              <Search className="w-4 h-4" />
              Find Leads
            </>
          )}
        </button>
      </form>

      {/* Error */}
      {error && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 mb-6">
          <p className="text-sm text-red-700 dark:text-red-400">❌ {error}</p>
        </div>
      )}

      {/* Results */}
      {results && (
        <div className="space-y-4">
          {/* Stats cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 text-center">
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{results.stats.total}</p>
              <p className="text-xs text-gray-500">Found</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 text-center">
              <p className="text-2xl font-bold text-green-600">{results.stats.saved}</p>
              <p className="text-xs text-gray-500">Saved</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-red-200 dark:border-red-800/50 p-4 text-center">
              <p className="text-2xl font-bold text-red-600">{results.stats.hot}</p>
              <p className="text-xs text-gray-500">🔥 Hot</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-orange-200 dark:border-orange-800/50 p-4 text-center">
              <p className="text-2xl font-bold text-orange-600">{results.stats.warm}</p>
              <p className="text-xs text-gray-500">🌡️ Warm</p>
            </div>
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 text-center">
              <p className="text-2xl font-bold text-gray-500">{results.stats.duplicates}</p>
              <p className="text-xs text-gray-500">Duplicates</p>
            </div>
          </div>

          {/* Success message */}
          <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl p-4 flex items-center justify-between">
            <p className="text-sm text-green-700 dark:text-green-400">
              ✅ {results.message}
            </p>
            <Link
              href={`/leads/${results.listId}`}
              className="inline-flex items-center gap-1 text-sm font-medium text-green-700 dark:text-green-400 hover:underline"
            >
              View List <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Leads table */}
          {results.leads.length > 0 && (
            <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-4 py-3">#</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-4 py-3">Name</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-4 py-3">ICP Score</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-4 py-3">Tier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {results.leads.map((lead, idx) => (
                    <tr key={lead.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors">
                      <td className="px-4 py-3 text-sm text-gray-400">{idx + 1}</td>
                      <td className="px-4 py-3">
                        <span className="text-sm font-medium text-gray-900 dark:text-white">{lead.name}</span>
                      </td>
                      <td className="px-4 py-3 w-40">
                        <ScoreBar score={lead.score} />
                      </td>
                      <td className="px-4 py-3">
                        <TierBadge tier={lead.tier} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Empty state when no search done yet */}
      {!results && !loading && !error && (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 py-16 text-center">
          <UserSearch className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
          <p className="text-sm text-gray-500 dark:text-gray-400">Enter your Ideal Customer Profile above and hit "Find Leads"</p>
          <p className="text-xs text-gray-400 mt-1">Leads will be auto-scored and saved to your "Auto-Prospect Leads" list.</p>
        </div>
      )}
    </div>
  )
}
