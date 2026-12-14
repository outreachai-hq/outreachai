'use client'

import { useEffect, useState } from 'react'
import {
  AlertCircle,
  Calendar,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  Unlock,
  X,
  XCircle,
} from 'lucide-react'

interface RunEvent {
  id: string
  type: string
  payload: Record<string, unknown> | null
  createdAt: string
}

interface RunDetailResponse {
  run: {
    id: string
    status: string
    currentStep: string
    attempts: number
    followUpsSent: number
    rebuttalsSent: number
    emailSubject: string | null
    emailBody: string | null
    replyBody: string | null
    replyClass: string | null
    bookingId: string | null
    meetingTime: string | null
    meetingVerified: boolean
    error: string | null
    createdAt: string
    contactEscrowed?: boolean
    unlockReason?: string | null
    unlockPriceCents?: number
    lead: {
      firstName: string
      lastName: string | null
      email: string | null
      company: string | null
      headline: string | null
      score: number
      linkedinUrl: string | null
    }
    events: RunEvent[]
    outcomes: Array<{ id: string; type: string; amountCents: number; status: string; createdAt: string }>
  }
  messages: Array<{
    id: string
    to: string
    subject: string
    status: string
    sentAt: string
    repliedAt: string | null
  }>
  booking: {
    id: string
    guestName: string
    guestEmail: string
    startAt: string
    endAt: string
    status: string
  } | null
}

interface Props {
  runId: string
  onClose: () => void
  onChanged: () => Promise<void>
}

export function BookedRunDrawer({ runId, onClose, onChanged }: Props) {
  const [data, setData] = useState<RunDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const res = await fetch(`/api/booked/runs/${runId}`)
        const json = await res.json()
        if (!active) return
        if (!res.ok) {
          setError(json.error || 'Could not load run details')
        } else {
          setData(json)
        }
      } catch {
        if (active) setError('Network error loading run details')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => {
      active = false
    }
  }, [runId])

  async function runAction(action: 'retry' | 'close') {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/booked/runs/${runId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || `Failed to ${action} run`)
        return
      }
      await onChanged()
      onClose()
    } catch {
      setError('Network error updating run')
    } finally {
      setBusy(false)
    }
  }

  async function reportNoShow() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/booked/runs/${runId}/dispute-noshow`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Prospect did not attend scheduled meeting' }),
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Failed to report no-show')
        return
      }
      await onChanged()
      onClose()
    } catch {
      setError('Network error reporting no-show')
    } finally {
      setBusy(false)
    }
  }

  async function unlockContactInDrawer() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/booked/runs/${runId}/unlock-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const json = await res.json()
      if (!res.ok) {
        setError(json.error || 'Failed to unlock contact PII')
        return
      }
      const reloadRes = await fetch(`/api/booked/runs/${runId}`)
      if (reloadRes.ok) {
        setData(await reloadRes.json())
      }
      await onChanged()
    } catch {
      setError('Network error unlocking contact PII')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]">
      <div className="w-full max-w-lg bg-white dark:bg-gray-900 h-full overflow-y-auto shadow-2xl border-l border-gray-200 dark:border-gray-800 p-5 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-gray-100 dark:border-gray-800 pb-3">
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
              {data ? `${data.run.lead.firstName} ${data.run.lead.lastName ?? ''}` : 'Run Timeline'}
            </h3>
            {data && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {data.run.lead.headline || data.run.lead.company || data.run.lead.email}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading && (
          <div className="py-12 flex justify-center">
            <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
          </div>
        )}

        {error && (
          <div className="rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {data && (
          <>
            {data.run.contactEscrowed && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 dark:bg-amber-950/30 dark:border-amber-800 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-200">
                    <Lock className="w-3.5 h-3.5 text-amber-600" />
                    Contact Escrow Active (Anti-Leakage Protection)
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void unlockContactInDrawer()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <Unlock className="w-3 h-3" />
                    Unlock (${((data.run.unlockPriceCents ?? 150) / 100).toFixed(2)})
                  </button>
                </div>
                <p className="text-[11px] text-amber-800 dark:text-amber-300/90 leading-relaxed">
                  Full surname, email domain, and LinkedIn URL unlock automatically when the prospect replies positively ($2) or attends a verified meeting ($25) — or unlock immediately via Stripe Billing.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 font-semibold">
                Step: {data.run.currentStep}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-medium">
                Status: {data.run.status}
              </span>
              <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 font-medium">
                ICP Score: {data.run.lead.score}/100
              </span>
              {data.run.lead.linkedinUrl && (
                <a
                  href={data.run.lead.linkedinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:underline ml-auto"
                >
                  LinkedIn <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {data.run.error && (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300">
                <strong>Note / Last Error:</strong> {data.run.error}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {(data.run.status === 'failed' || data.run.status === 'paused') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction('retry')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Retry Step
                </button>
              )}
              {data.run.status !== 'completed' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => runAction('close')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" /> Close Run
                </button>
              )}
              {(data.run.bookingId || data.run.currentStep === 'meeting_proposed') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={reportNoShow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 disabled:opacity-50"
                >
                  Report No-Show / Cancel
                </button>
              )}
            </div>

            {data.booking && (
              <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-800 dark:text-emerald-200">
                  <Calendar className="w-3.5 h-3.5" />
                  Booking ({data.booking.status})
                </div>
                <p className="text-emerald-700 dark:text-emerald-300">
                  {new Date(data.booking.startAt).toLocaleString()} ({data.booking.guestEmail})
                </p>
              </div>
            )}

            {data.run.emailSubject && (
              <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-3 space-y-1.5">
                <p className="text-xs font-semibold text-gray-800 dark:text-gray-200 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-blue-600" />
                  Outreach Draft: {data.run.emailSubject}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                  {data.run.emailBody}
                </p>
              </div>
            )}

            {data.run.replyBody && (
              <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50/40 dark:bg-blue-950/20 p-3 space-y-1">
                <p className="text-xs font-semibold text-blue-800 dark:text-blue-200">
                  Prospect Reply {data.run.replyClass ? `(${data.run.replyClass})` : ''}
                </p>
                <p className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                  {data.run.replyBody}
                </p>
              </div>
            )}

            {data.run.events.some((ev) => ev.type.startsWith('whatsapp_')) && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 p-3 space-y-2">
                <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-[#25D366]" />
                  WhatsApp Messages &amp; Replies (
                  {data.run.events.filter((ev) => ev.type.startsWith('whatsapp_')).length})
                </p>
                <div className="space-y-2">
                  {data.run.events
                    .filter((ev) => ev.type.startsWith('whatsapp_'))
                    .map((ev) => {
                      const p = (ev.payload ?? {}) as Record<string, unknown>
                      const isOutbound = ev.type === 'whatsapp_sent'
                      const toPhone = typeof p.to === 'string' ? p.to : null
                      const mode = typeof p.mode === 'string' ? p.mode : null
                      const outboundMsg = typeof p.message === 'string' ? p.message : null
                      const inboundMsg = typeof p.inboundBody === 'string' ? p.inboundBody : null
                      const cls = typeof p.classification === 'string' ? p.classification : null
                      return (
                        <div
                          key={`wa-${ev.id}`}
                          className="rounded-md bg-white dark:bg-gray-900 border border-emerald-100 dark:border-emerald-900/60 px-2.5 py-2 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-900 dark:text-emerald-200">
                              {isOutbound
                                ? `Outbound WhatsApp${toPhone ? ` (+${toPhone.replace(/^\+/, '')})` : ''}`
                                : `Inbound WhatsApp Reply${cls ? ` · ${cls}` : ''}`}
                            </span>
                            <span className="text-[10px] text-gray-400">
                              {new Date(ev.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {mode && (
                            <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                              {mode === 'wa_me' ? '1-Click WhatsApp Web' : 'Live Baileys Socket'}
                            </span>
                          )}
                          {(outboundMsg || inboundMsg) && (
                            <p className="text-xs text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
                              {outboundMsg || inboundMsg}
                            </p>
                          )}
                        </div>
                      )
                    })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Event Timeline ({data.run.events.length})
              </h4>
              <div className="space-y-2">
                {data.run.events.map((ev) => {
                  const isWaEvent = ev.type.startsWith('whatsapp_')
                  return (
                    <div
                      key={ev.id}
                      className={`rounded-lg border px-3 py-2 text-xs ${
                        isWaEvent
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/60'
                          : 'bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-gray-900 dark:text-gray-100 flex items-center gap-1.5">
                          {isWaEvent && <MessageSquare className="w-3 h-3 text-[#25D366]" />}
                          {ev.type}
                        </span>
                        <span className="text-[11px] text-gray-400">
                          {new Date(ev.createdAt).toLocaleString()}
                        </span>
                      </div>
                      {ev.payload && Object.keys(ev.payload).length > 0 && (
                        <pre className="mt-1 text-[11px] text-gray-500 dark:text-gray-400 overflow-x-auto">
                          {JSON.stringify(ev.payload)}
                        </pre>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
