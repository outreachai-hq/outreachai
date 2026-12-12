'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  Puzzle,
  Send,
  Sparkles,
  UserPlus,
  X,
  Zap,
} from 'lucide-react'
import { CHROME_STORE_URL } from '@/lib/extension'
import { cn } from '@/lib/cn'
import {
  type AutopilotBatchState,
  ONE_CLICK_DEFAULT_DM_TEMPLATE,
  type QueuedAutopilotItem,
  startOneClickLinkedInAutopilot,
  triggerExtensionAutopilot,
} from '@/lib/linkedinAutopilotClient'

export interface BulkLeadItem {
  id: string
  name: string
  company?: string | null
  headline?: string | null
  linkedinUrl?: string | null
}

const DEFAULT_CONNECT_TEMPLATE =
  'Hi {{firstName}}, came across your work at {{company}} and would love to connect! Open to a quick exchange?'

const DEFAULT_DM_TEMPLATE = ONE_CLICK_DEFAULT_DM_TEMPLATE

function previewMessage(
  template: string,
  lead: BulkLeadItem | undefined,
  meetingUrl: string,
): string {
  const full = lead?.name?.trim() || 'Priya Sharma'
  const parts = full.split(' ')
  const firstName = parts[0] || 'there'
  const lastName = parts.slice(1).join(' ')
  const company = lead?.company?.trim() || 'your team'
  const headline = lead?.headline?.trim() || 'your role'

  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, firstName)
    .replace(/\{\{\s*lastName\s*\}\}/gi, lastName)
    .replace(/\{\{\s*name\s*\}\}/gi, full)
    .replace(/\{\{\s*company\s*\}\}/gi, company)
    .replace(/\{\{\s*headline\s*\}\}/gi, headline)
    .replace(/\{\{\s*meetingLink\s*\}\}/gi, meetingUrl)
    .trim()
}

export function BulkLinkedInModal({
  open,
  onClose,
  leads,
  onQueued,
  onAutopilotStarted,
}: {
  open: boolean
  onClose: () => void
  leads: BulkLeadItem[]
  onQueued?: () => void
  onAutopilotStarted?: (batch: AutopilotBatchState) => void
}) {
  const [actionType, setActionType] = useState<'connection_request' | 'chat_message'>('chat_message')
  const [template, setTemplate] = useState(DEFAULT_DM_TEMPLATE)
  const [autoReplyAndBook, setAutoReplyAndBook] = useState(true)
  const [meetingUrl, setMeetingUrl] = useState('https://outreachai.in/meet/your-link')
  const [submitting, setSubmitting] = useState(false)
  const [retryingExt, setRetryingExt] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [queuedItems, setQueuedItems] = useState<QueuedAutopilotItem[] | null>(null)
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set())
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const eligibleLeads = useMemo(
    () => leads.filter((l) => Boolean(l.linkedinUrl && l.linkedinUrl.includes('linkedin.com'))),
    [leads],
  )
  const targetLeads = eligibleLeads.length > 0 ? eligibleLeads : leads

  useEffect(() => {
    if (!open) return
    setError(null)
    setQueuedItems(null)
    setCompletedIds(new Set())
    fetch('/api/meetings/ensure', { method: 'POST' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.url) setMeetingUrl(d.url)
      })
      .catch(() => {})
  }, [open])

  function switchMode(next: 'connection_request' | 'chat_message') {
    setActionType(next)
    if (next === 'connection_request' && template === DEFAULT_DM_TEMPLATE) {
      setTemplate(DEFAULT_CONNECT_TEMPLATE)
    } else if (next === 'chat_message' && template === DEFAULT_CONNECT_TEMPLATE) {
      setTemplate(DEFAULT_DM_TEMPLATE)
    }
  }

  function insertToken(token: string) {
    setTemplate((prev) => `${prev}${prev.endsWith(' ') || prev.length === 0 ? '' : ' '}${token}`)
  }

  async function handleQueueOutreach() {
    if (targetLeads.length === 0) {
      setError('No leads with LinkedIn profiles selected.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const batch = await startOneClickLinkedInAutopilot({
        leadIds: targetLeads.map((l) => l.id),
        actionType,
        messageTemplate: template,
        autoReplyAndBook,
      })
      if (batch.meetingUrl) setMeetingUrl(batch.meetingUrl)
      onQueued?.()
      onAutopilotStarted?.(batch)
      if (batch.extensionStarted) {
        onClose()
        return
      }
      setQueuedItems(batch.queuedItems)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue LinkedIn messages')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleStartExtensionNow() {
    if (!queuedItems || queuedItems.length === 0) return
    setRetryingExt(true)
    const handoff = await triggerExtensionAutopilot(queuedItems)
    setRetryingExt(false)
    if (handoff.extensionStarted) {
      onAutopilotStarted?.({
        queuedItems,
        meetingUrl,
        extensionStarted: true,
        startedAt: Date.now(),
      })
      onClose()
    }
  }

  async function handleCopyAndOpen(item: QueuedAutopilotItem) {
    try {
      await navigator.clipboard.writeText(item.message)
      setCopiedId(item.actionId)
      setTimeout(() => setCopiedId((prev) => (prev === item.actionId ? null : prev)), 2000)
    } catch {
      // clipboard unavailable
    }

    window.open(item.linkedinUrl, '_blank', 'noopener,noreferrer')

    fetch(`/api/linkedin-actions/${encodeURIComponent(item.actionId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done' }),
    }).catch(() => {})

    setCompletedIds((prev) => new Set(prev).add(item.actionId))
  }

  if (!open) return null

  const previewText = previewMessage(template, targetLeads[0], meetingUrl)
  const overConnectLimit = actionType === 'connection_request' && previewText.length > 300

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]">
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <Send className="w-4 h-4 text-blue-600" />
              {queuedItems
                ? `${queuedItems.length} LinkedIn Messages Ready to Send`
                : `Send LinkedIn Outreach (${targetLeads.length} lead${targetLeads.length === 1 ? '' : 's'})`}
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              {queuedItems
                ? 'Auto-fill via the Chrome Extension or click Copy & Open for instant 1-to-1 sending.'
                : 'Personalize once — replies sync into Inbox and auto-propose your meeting link.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {!queuedItems ? (
            <>
              {/* Action Type Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => switchMode('chat_message')}
                  className={cn(
                    'text-left p-3 rounded-xl border transition-all',
                    actionType === 'chat_message'
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 ring-1 ring-blue-600'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300',
                  )}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                    <MessageSquare className="w-4 h-4 text-blue-600" />
                    Direct Message (DM)
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Full personalized message with your meeting link included.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => switchMode('connection_request')}
                  className={cn(
                    'text-left p-3 rounded-xl border transition-all',
                    actionType === 'connection_request'
                      ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 ring-1 ring-blue-600'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300',
                  )}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
                    <UserPlus className="w-4 h-4 text-blue-600" />
                    Connect + Note (&le;300 chars)
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Sends a warm connection note first, then continues on reply.
                  </p>
                </button>
              </div>

              {/* Template Editor */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    Personalized Message Template
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: '+ First Name', token: '{{firstName}}' },
                      { label: '+ Company', token: '{{company}}' },
                      { label: '+ Role', token: '{{headline}}' },
                      { label: '+ Meeting Link', token: '{{meetingLink}}' },
                    ].map((chip) => (
                      <button
                        key={chip.token}
                        type="button"
                        onClick={() => insertToken(chip.token)}
                        className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 transition-colors"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                </div>

                <textarea
                  rows={4}
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-950 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />

                {overConnectLimit && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    Note: LinkedIn connection notes max out at 300 characters (auto-trimmed on send, or switch to Direct Message).
                  </p>
                )}
              </div>

              {/* Live Preview */}
              <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 space-y-1">
                <div className="flex items-center justify-between text-[11px] text-gray-400">
                  <span>Live Preview ({targetLeads[0]?.name || 'Sample Lead'})</span>
                  <span>{previewText.length} chars</span>
                </div>
                <p className="text-xs text-gray-800 dark:text-gray-200 whitespace-pre-wrap leading-relaxed">
                  {previewText}
                </p>
              </div>

              {/* Auto-Continue & Meeting Scheduler Toggle */}
              <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoReplyAndBook}
                  onChange={(e) => setAutoReplyAndBook(e.target.checked)}
                  className="mt-0.5 rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                />
                <div className="text-xs">
                  <p className="font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                    Auto-continue conversation &amp; schedule meeting on reply
                  </p>
                  <p className="text-gray-600 dark:text-gray-400 mt-0.5">
                    When a prospect replies on LinkedIn, OutReachAI automatically drafts the next conversational response with your booking link (<code className="font-mono text-[11px]">{meetingUrl}</code>) in Inbox &amp; Outreach Queue.
                  </p>
                </div>
              </label>
            </>
          ) : (
            /* Delivery Runner View */
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 flex flex-col gap-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                    <Puzzle className="w-4 h-4" />
                    Hands-Free Auto-Send with Chrome Extension (v1.6)
                  </p>
                  <p className="text-xs text-blue-700 dark:text-blue-300">
                    Load <strong>OutReachAI Extension v1.6</strong> in Chrome to send all {queuedItems.length} messages automatically into LinkedIn DMs without clicking Send on each profile.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartExtensionNow}
                    disabled={retryingExt}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap transition-colors disabled:opacity-60"
                  >
                    {retryingExt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                    Start Auto-Sending Now
                  </button>
                  <a
                    href={CHROME_STORE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-gray-900 border border-blue-200 dark:border-blue-700 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-gray-800 whitespace-nowrap transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Add to Chrome (1-Click)
                  </a>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                    Or Send Step-by-Step ({completedIds.size}/{queuedItems.length} opened)
                  </p>
                  <Link
                    href="/inbox"
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    Open Unified Inbox <Calendar className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="divide-y divide-gray-100 dark:divide-gray-800 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
                  {queuedItems.map((item) => {
                    const done = completedIds.has(item.actionId)
                    const copied = copiedId === item.actionId
                    return (
                      <div
                        key={item.actionId}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white dark:bg-gray-900"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                              {item.name}
                            </span>
                            {item.company && (
                              <span className="text-xs text-gray-500 truncate">· {item.company}</span>
                            )}
                            {done && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                            {item.message}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleCopyAndOpen(item)}
                          className={cn(
                            'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors',
                            done
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-900 dark:text-white',
                          )}
                        >
                          {copied ? (
                            <>
                              <Check className="w-3.5 h-3.5" /> Copied &amp; Opened
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> {done ? 'Open Again' : 'Copy Msg & Open'}
                            </>
                          )}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-gray-200 dark:border-gray-800 flex items-center justify-end gap-2.5 bg-gray-50/60 dark:bg-gray-950/60">
          {!queuedItems ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-xs sm:text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || !template.trim() || targetLeads.length === 0}
                onClick={handleQueueOutreach}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 transition-colors"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Preparing {targetLeads.length} Messages…
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4" />
                    Auto-Send to {targetLeads.length} Lead{targetLeads.length === 1 ? '' : 's'}
                  </>
                )}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-lg text-xs sm:text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
