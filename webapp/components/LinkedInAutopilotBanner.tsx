'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Square,
  X,
  Zap,
} from 'lucide-react'
import { CHROME_STORE_URL } from '@/lib/extension'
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
  const [stepIdx, setStepIdx] = useState(0)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [stopped, setStopped] = useState(false)

  useEffect(() => {
    setStopped(false)
    setStepIdx(0)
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

  const items = batch.queuedItems
  const total = summary?.total ?? items.length
  const sent = summary?.sent ?? 0
  const isConnectBatch = items.every((i) => i.actionType === 'connection_request')
  const failed = summary?.failed ?? 0
  const pending = summary?.pending ?? Math.max(0, total - sent - failed)
  const finished = pending === 0 && total > 0
  const progressPct = total > 0 ? Math.min(100, Math.round(((sent + failed) / total) * 100)) : 0

  async function handleNextQuickLead() {
    if (!batch) return
    const current = items[stepIdx]
    // Mark current lead done when advancing
    if (current) {
      fetch(`/api/linkedin-actions/${encodeURIComponent(current.actionId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done' }),
      }).catch(() => {})
    }

    const nextIdx = stepIdx + 1
    if (nextIdx >= items.length) {
      setSummary({ total: items.length, sent: items.length, pending: 0, failed: 0 })
      onComplete?.()
      return
    }

    const nextLead = items[nextIdx]
    setStepIdx(nextIdx)
    try {
      await navigator.clipboard?.writeText(nextLead.message)
      setCopiedNotice(true)
      setTimeout(() => setCopiedNotice(false), 2000)
    } catch {
      // ignore
    }

    window.open(nextLead.linkedinUrl, '_blank', 'noopener,noreferrer')
  }

  async function handleResumeExtension() {
    if (!batch) return
    const handoff = await triggerExtensionAutopilot(batch.queuedItems)
    const updated: AutopilotBatchState = {
      ...batch,
      extensionStarted: handoff.extensionStarted,
      tabLaunchedDirectly: handoff.tabLaunchedDirectly,
      extensionError: handoff.error ?? null,
    }
    saveAutopilotBatchToSession(updated)
    onBatchChange(updated)
    setStopped(false)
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
              All LinkedIn Messages Sent! ({sent}/{total} delivered)
            </p>
            <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
              Replies sync to your Unified Inbox automatically with your booking link (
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

  // Zero-Extension / Quick-Send Mode (Zero technical jargon!)
  if (!batch.extensionStarted) {
    const currentLead = items[Math.min(stepIdx, items.length - 1)]
    const nextLead = items[stepIdx + 1]
    return (
      <div className="rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/30 p-4 space-y-3 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              Opened {currentLead?.name || 'Lead'} on LinkedIn ({stepIdx + 1} of {items.length}) —{' '}
              {isConnectBatch ? 'Connection Note Copied!' : 'Message Copied!'}
            </p>
            <p className="text-xs text-gray-600 dark:text-gray-300 mt-0.5">
              {isConnectBatch
                ? 'With the OutReachAI Chrome Extension active, connection requests send hands-free. Without it, click Connect → Add a note, press '
                : 'With the OutReachAI Chrome Extension active, DMs send hands-free. Without it, just press '}
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 font-mono text-[10px]">
                Ctrl+V
              </kbd>{' '}
              to paste &amp; click <strong>Next Lead</strong> below!
            </p>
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
            onClick={handleNextQuickLead}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors shadow-sm"
          >
            {copiedNotice ? (
              <>
                <Check className="w-3.5 h-3.5" /> Copied &amp; Opened!
              </>
            ) : nextLead ? (
              <>
                Next Lead ({stepIdx + 2}/{items.length}): {nextLead.name} <ArrowRight className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" /> Finish All ({items.length}/{items.length})
              </>
            )}
          </button>

          <a
            href={CHROME_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-blue-600" />
            Add 1-Click Chrome Extension
          </a>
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
                : isConnectBatch
                  ? `Sending Connection Requests via Your LinkedIn: ${sent} / ${total} Sent`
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
              onClick={handleResumeExtension}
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
