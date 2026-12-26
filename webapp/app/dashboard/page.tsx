'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Users,
  Megaphone,
  MessageSquare,
  Plus,
  Mail,
  TrendingUp,
  AlertTriangle,
  RefreshCw,
  ListTodo,
  Bot,
  Phone,
  CalendarDays,
} from 'lucide-react'
import OnboardingChecklist from '@/components/OnboardingChecklist'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface DashboardStats {
  totalLeads: number
  activeCampaigns: number
  totalContacts: number
  totalReplies: number
  replies?: number // legacy alias
  replyRate: string
  hotLeadsCount?: number
  emailsSent?: number
  sparklineEmailsSent?: number[]
  sparklineReplies?: number[]
}

interface PipelineStats {
  totalPipeline: number
  openDeals: number
  wonThisMonth: number
  avgDealSize: number
  closeRate: number
}

// ---------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------
function Sparkline({ data, color = '#3b82f6' }: { data: number[]; color?: string }) {
  if (!data || data.length < 2) return null
  const max = Math.max(...data, 1)
  const w = 80, h = 24, pts = data.length
  const points = data.map((v, i) => {
    const x = (i / (pts - 1)) * w
    const y = h - (v / max) * h
    return `${x},${y}`
  }).join(' ')
  return (
    <svg width={w} height={h} className="opacity-60">
      <polyline points={points} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------
export default function DashboardPage() {
  const { data: session, status } = useSession()
  const router = useRouter()

  const [stats, setStats] = useState<DashboardStats | null>(null)
  const [statsLoading, setStatsLoading] = useState(true)
  const [statsError, setStatsError] = useState<string | null>(null)
  const [pipelineStats, setPipelineStats] = useState<PipelineStats | null>(null)

  // Redirect if not authed
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  // Fetch stats
  const fetchStats = useCallback(async () => {
    setStatsLoading(true)
    setStatsError(null)
    try {
      const [dashResult, pipelineResult] = await Promise.allSettled([
        fetch('/api/dashboard/stats'),
        fetch('/api/deals/stats'),
      ])

      let dashFailed = false
      let pipelineFailed = false

      if (dashResult.status === 'fulfilled' && dashResult.value.ok) {
        const data = await dashResult.value.json()
        setStats(data)
      } else {
        dashFailed = true
      }

      if (pipelineResult.status === 'fulfilled' && pipelineResult.value.ok) {
        const data = await pipelineResult.value.json()
        setPipelineStats(data)
      } else {
        pipelineFailed = true
      }

      if (dashFailed && pipelineFailed) {
        setStatsError("We couldn't load your dashboard and pipeline metrics right now. Please try again.")
      } else if (dashFailed) {
        setStatsError("We couldn't load your outreach metrics right now. Please try again.")
      } else if (pipelineFailed) {
        setStatsError("We couldn't load your sales pipeline metrics right now. Please try again.")
      }
    } catch {
      setStatsError("We couldn't reach the server to load your metrics. Check your connection and retry.")
    } finally {
      setStatsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (status !== 'authenticated') return
    const t = setTimeout(() => fetchStats(), 0)
    return () => clearTimeout(t)
  }, [status, fetchStats])

  if (status === 'loading') {
    return (
      <div className="p-8 text-center text-gray-400 text-sm">Loading…</div>
    )
  }

  if (!session) return null

  const userName = session.user?.name ?? session.user?.email ?? 'there'

  return (
    <div className="p-4 md:p-8 max-w-4xl">
      {/* ── Beta banner ── */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900 rounded-lg text-sm">
        <span className="text-emerald-700 dark:text-emerald-200 font-medium">
          🎉 OutreachAI is in beta — all features are free, forever for early users.
        </span>
        <span className="sm:ml-auto">
          <Link href="/settings/team" className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700 dark:text-emerald-200 hover:underline">
            Invite your team →
          </Link>
        </span>
      </div>

      {/* ── Top bar (welcome) ── */}
      <div className="flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white whitespace-nowrap">
            Welcome back, {userName.split(' ')[0]}
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Here&apos;s what&apos;s happening with your outreach.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href="https://www.producthunt.com/products/outreachai-in?launch=outreachai-in"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-sm font-semibold text-orange-700 dark:text-orange-200 bg-orange-50 dark:bg-orange-950/50 border border-orange-200 dark:border-orange-800/70 rounded-lg px-4 py-2 hover:bg-orange-100 dark:hover:bg-orange-900/50 transition-colors"
          >
            We&apos;re live on Product Hunt — support us!
          </a>
          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-full px-3 py-1">
            All features free during beta
          </span>
        </div>
      </div>

      {/* ── Onboarding checklist ── */}
      <OnboardingChecklist />

      {/* ── Stats error banner ── */}
      {statsError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200 text-sm"
        >
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 sm:mt-0 text-amber-600 dark:text-amber-400" />
            <span>{statsError}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchStats()}
            disabled={statsLoading}
            className="self-start sm:self-auto flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-100 dark:bg-amber-900/60 hover:bg-amber-200 dark:hover:bg-amber-900 text-amber-900 dark:text-amber-100 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${statsLoading ? 'animate-spin' : ''}`} />
            Retry
          </button>
        </div>
      )}

      {/* ── Stats row ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {statsLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5 animate-pulse"
            >
              <div className="h-8 bg-gray-100 dark:bg-gray-700 rounded mb-2 w-16" />
              <div className="h-3 bg-gray-100 dark:bg-gray-700 rounded w-24" />
            </div>
          ))
        ) : (
          <>
            <StatCard
              icon={<Users className="w-5 h-5" />}
              color="text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60"
              value={stats ? stats.totalLeads : '—'}
              label="Total Leads"
            />
            <StatCard
              icon={<Megaphone className="w-5 h-5" />}
              color="text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-950/60"
              value={stats ? stats.activeCampaigns : '—'}
              label="Active Campaigns"
            />
            <StatCard
              icon={<Mail className="w-5 h-5" />}
              color="text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60"
              value={stats ? (stats.emailsSent ?? 0) : '—'}
              label="Emails Sent"
              sparkline={stats?.sparklineEmailsSent}
              sparklineColor="#3b82f6"
            />
            <StatCard
              icon={<MessageSquare className="w-5 h-5" />}
              color="text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60"
              value={stats ? (stats.totalReplies ?? stats.replies ?? 0) : '—'}
              label="Replies"
              sparkline={stats?.sparklineReplies}
              sparklineColor="#8b5cf6"
            />
          </>
        )}
      </div>

      {/* ── Pipeline card ── */}
      <div className="mb-6">
        <Link
          href="/pipeline"
          className="block bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5 hover:border-blue-300 dark:hover:border-blue-600 hover:shadow-sm transition-all group"
        >
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <div className="flex items-center justify-center w-10 h-10 rounded-lg text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 flex-shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-white">Pipeline</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">Sales pipeline</p>
              </div>
            </div>
            <span className="text-xs text-blue-600 dark:text-blue-400 font-medium group-hover:underline">View →</span>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400">Total pipeline</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">
                {statsLoading
                  ? '—'
                  : pipelineStats
                  ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(pipelineStats.totalPipeline)
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400">Open deals</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">
                {statsLoading ? '—' : pipelineStats ? pipelineStats.openDeals : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500 dark:text-gray-400">Close rate</p>
              <p className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">
                {statsLoading ? '—' : pipelineStats ? `${pipelineStats.closeRate}%` : '—'}
              </p>
            </div>
          </div>
        </Link>
      </div>

      {/* ── Quick actions ── */}
      <div className="flex flex-wrap gap-2 mb-6">
        <Link href="/booked" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <CalendarDays className="w-4 h-4 text-blue-600 dark:text-blue-400" /> Automate Agent
        </Link>
        <Link href="/calls" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Phone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Calls &amp; Dialer
        </Link>
        <Link href="/campaigns/new" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Plus className="w-4 h-4" /> New campaign
        </Link>
        <Link href="/leads" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Users className="w-4 h-4" /> Import leads
        </Link>
        <Link href="/inbox" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <MessageSquare className="w-4 h-4" /> Open inbox
        </Link>
        <Link href="/outreach-queue" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <ListTodo className="w-4 h-4" /> Outreach Queue
        </Link>
        <Link href="/agent" className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
          <Bot className="w-4 h-4" /> AI Agent
        </Link>
      </div>
    </div>
  )
}

function StatCard({
  icon,
  color,
  value,
  label,
  sparkline,
  sparklineColor,
}: {
  icon: React.ReactNode
  color: string
  value: string | number
  label: string
  sparkline?: number[]
  sparklineColor?: string
}) {
  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5 flex items-center gap-4">
      <div
        className={`flex items-center justify-center w-10 h-10 rounded-lg flex-shrink-0 ${color}`}
      >
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-2xl font-bold text-gray-900 dark:text-white">{value}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{label}</p>
        {sparkline && sparkline.length >= 2 && (
          <div className="mt-1.5">
            <Sparkline data={sparkline} color={sparklineColor} />
          </div>
        )}
      </div>
    </div>
  )
}
