'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Puzzle,
  Square,
  X,
  Zap,
} from 'lucide-react'
import {
  type AutopilotBatchState,
  saveAutopilotBatchToSession,
  stopExtensionAutopilot,
  triggerExtensionAutopilot,
} from '@/lib/linkedinAutopilotClient'

interface StatusSummary {
  total: number
  sent: number
  pending: number
  failed: number
}

export function LinkedInAutopilotBanner({
  batch,
  onBatchChange,
  onComplete,
}: {
  batch: AutopilotBatchState | null
  onBatchChange: (next: AutopilotBatchState | null) => void
  onComplete?: () => void
}) {
  const [summary, setSummary] = useState<StatusSummary | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [stopped, setStopped] = useState(false)

  useEffect(() => {
    setStopped(false)
    if (!batch || batch.queuedItems.length === 0) {
      setSummary(null)
      return
    }

    const totalCount = batch.queuedItems.length
    setSummary((prev) => prev ?? { total: totalCount, sent: 0, pending: totalCount, failed: 0 })

    const idsParam = batch.queuedItems.map((i) => i.actionId).join(',')
    let cancelled = false
    let intervalId: ReturnType<typeof setInterval> | null = null

    async function poll() {
      try {
        const res = await fetch(`/api/linkedin-actions/status?ids=${encodeURIComponent(idsParam)}`)
        if (!res.ok || cancelled) return
        const data = await res.json()
        if (cancelled) return
        const nextSummary: StatusSummary = {
          total: data.total || totalCount,
          sent: data.sent || 0,
          pending: typeof data.pending === 'number' ? data.pending : totalCount,
          failed: data.failed || 0,
        }
        setSummary(nextSummary)

        // If extension started delivering via #oa_boot on LinkedIn tab, automatically switch banner to active progress!
        if (nextSummary.sent > 0 && batch && !batch.extensionStarted) {
          const updated = { ...batch, extensionStarted: true, extensionError: null }
          saveAutopilotBatchToSession(updated)
          onBatchChange(updated)
        }

        if (nextSummary.pending === 0 && nextSummary.total > 0) {
          if (intervalId) clearInterval(intervalId)
          onComplete?.()
        }
      } catch {
        // non-fatal
      }
    }

    void poll()
    intervalId = setInterval(poll, 2500)

    return () => {
      cancelled = true
      if (intervalId) clearInterval(intervalId)
    }
  }, [batch, onBatchChange, onComplete])

  if (!batch || batch.queuedItems.length === 0) return null

  const total = summary?.total ?? batch.queuedItems.length
  const sent = summary?.sent ?? 0
  const failed = summary?.failed ?? 0
  const pending = summary?.pending ?? Math.max(0, total - sent - failed)
  const finished = pending === 0 && total > 0
  const progressPct = total > 0 ? Math.min(100, Math.round(((sent + failed) / total) * 100)) : 0

  async function handleRetryExtension() {
    if (!batch) return
    setRetrying(true)
    const handoff = await triggerExtensionAutopilot(batch.queuedItems)
    const updated: AutopilotBatchState = {
      ...batch,
      extensionStarted: handoff.extensionStarted,
      tabLaunchedDirectly: handoff.tabLaunchedDirectly,
      extensionError: handoff.error ?? null,
    }
    saveAutopilotBatchToSession(updated)
    onBatchChange(updated)
    setRetrying(false)
  }

  function handleStop() {
    stopExtensionAutopilot()
    setStopped(true)
  }

  function handleDismiss() {
    saveAutopilotBatchToSession(null)
    onBatchChange(null)
  }

  if (finished) {
    return (
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/90 dark:bg-emerald-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
              All LinkedIn DMs Sent! ({sent}/{total} delivered{failed > 0 ? ` · ${failed} skipped` : ''})
            </p>
            <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
              Whenever a lead replies on LinkedIn, OutReachAI automatically replies and shares your meeting booking link (
              <code className="font-mono text-[11px]">{batch.meetingUrl}</code>).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 self-end sm:self-center">
          <Link
            href="/inbox"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap transition-colors"
          >
            <Calendar className="w-3.5 h-3.5" />
            Open Unified Inbox
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
            aria-label="Dismiss banner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    )
  }

  if (!batch.extensionStarted) {
    return (
      <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/30 p-4 space-y-3 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Puzzle className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-gray-900 dark:text-white">
                LinkedIn Opened ({sent}/{total} Sent) — Message Copied &amp; Autopilot Ready
              </p>
              <p className="text-xs text-gray-700 dark:text-gray-300 mt-0.5 leading-relaxed">
                If LinkedIn is already auto-sending in the opened tab, sit back — progress updates here live!{' '}
                <strong>If it is not auto-clicking Send yet:</strong> you likely have the older Chrome Web Store extension (v1.5) installed.{' '}
                In <code className="font-mono">chrome://extensions</code>, <strong>turn OFF the old Web Store copy</strong> and click{' '}
                <strong>Load unpacked</strong> with <strong>Extension v1.7</strong> below!
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="p-1 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            aria-label="Dismiss"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRetryExtension}
            disabled={retrying}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-60 transition-colors shadow-sm"
          >
            {retrying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
            Launch LinkedIn Auto-Send ({total}) <ExternalLink className="w-3 h-3" />
          </button>
          <a
            href="/outreachai-extension-v1.7.zip"
            download
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            Download Autopilot v1.7 (.zip)
          </a>
          <Link
            href="/download-extension"
            className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline px-1.5 py-1"
          >
            30-sec Setup Steps →
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/80 dark:bg-blue-950/40 p-4 space-y-2.5 shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5">
          {stopped ? (
            <Square className="w-4 h-4 text-amber-600 flex-shrink-0" />
          ) : (
            <Loader2 className="w-4 h-4 text-blue-600 animate-spin flex-shrink-0" />
          )}
          <div>
            <p className="text-sm font-bold text-gray-900 dark:text-white">
              {stopped
                ? `Autopilot Paused (${sent}/${total} sent)`
                : `Sending DMs Automatically via Your LinkedIn: ${sent} / ${total} Delivered`}
            </p>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              {stopped
                ? 'Click Resume to finish sending the remaining messages.'
                : 'Hands-free mode active — opening each lead with safe ~7s human pacing & auto-clicking Send.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-center">
          {stopped ? (
            <button
              type="button"
              onClick={handleRetryExtension}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
            >
              <Zap className="w-3.5 h-3.5" /> Resume
            </button>
          ) : (
            <button
              type="button"
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <Square className="w-3 h-3" /> Stop
            </button>
          )}
          <Link
            href="/inbox"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 transition-colors"
          >
            Inbox
          </Link>
        </div>
      </div>

      <div className="w-full h-2 rounded-full bg-blue-100 dark:bg-blue-900/60 overflow-hidden">
        <div
          className="h-full bg-blue-600 rounded-full transition-all duration-500"
          style={{ width: `${Math.max(6, progressPct)}%` }}
        />
      </div>
    </div>
  )
}
