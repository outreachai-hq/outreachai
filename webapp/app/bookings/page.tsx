'use client'

import { useState, useEffect, useCallback } from 'react'
import { Copy, Check, Calendar, Clock, Mail, X, Loader2, ExternalLink, Settings } from 'lucide-react'
import Link from 'next/link'
import AppShell from '@/components/AppShell'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useToast } from '@/components/ToastProvider'

interface Booking {
  id: string
  guestName: string
  guestEmail: string
  startAt: string
  endAt: string
  notes: string | null
  status: string
  cancelToken: string
}

function formatBookingTime(startAt: string, endAt: string): string {
  const start = new Date(startAt)
  const end = new Date(endAt)
  const dateStr = start.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
  const startTime = start.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  const endTime = end.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  const durationMins = Math.round((end.getTime() - start.getTime()) / 60000)
  return `${dateStr} · ${startTime} – ${endTime} (${durationMins} min)`
}

export default function BookingsPage() {
  const confirm = useConfirm()
  const { toast } = useToast()
  const [bookings, setBookings] = useState<Booking[]>([])
  const [slug, setSlug] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [copied, setCopied] = useState(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const loadBookings = useCallback(async () => {
    setLoading(true)
    try {
      const r = await fetch('/api/meetings/bookings?all=1')
      if (r.ok) {
        const d = await r.json()
        setBookings(d.bookings ?? [])
        if (d.slug) setSlug(d.slug)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadBookings()
  }, [loadBookings])

  function copyLink() {
    if (!slug) return
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://outreachai.in'
    navigator.clipboard.writeText(`${origin}/meet/${slug}`).then(() => {
      setCopied(true)
      toast({ title: 'Booking link copied', variant: 'success' })
      setTimeout(() => setCopied(false), 2000)
    })
  }

  async function cancelBooking(booking: Booking) {
    const ok = await confirm({
      title: 'Cancel this meeting?',
      description: `Are you sure you want to cancel your scheduled meeting with ${booking.guestName}?`,
      confirmLabel: 'Cancel meeting',
      variant: 'danger',
    })
    if (!ok) return

    setCancellingId(booking.id)
    try {
      const r = await fetch(`/api/meetings/bookings/${booking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled' }),
      })
      if (r.ok) {
        setBookings((prev) =>
          prev.map((b) => (b.id === booking.id ? { ...b, status: 'cancelled' } : b)),
        )
        toast({ title: 'Meeting cancelled', variant: 'success' })
      } else {
        const err = await r.json().catch(() => ({}))
        toast({ title: err.error || 'Failed to cancel meeting', variant: 'error' })
      }
    } catch {
      toast({ title: 'Network error while cancelling meeting', variant: 'error' })
    } finally {
      setCancellingId(null)
    }
  }

  const now = new Date()
  const upcomingBookings = bookings
    .filter((b) => new Date(b.endAt) >= now && b.status === 'confirmed')
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())

  const pastBookings = bookings
    .filter((b) => new Date(b.endAt) < now || b.status === 'cancelled')
    .sort((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime())

  const cancelledUpcomingCount = bookings.filter(
    (b) => new Date(b.endAt) >= now && b.status === 'cancelled',
  ).length

  const displayBookings = tab === 'upcoming' ? upcomingBookings : pastBookings

  return (
    <AppShell>
      <div className="px-4 sm:px-6 py-6 max-w-3xl mx-auto">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-white">Bookings</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
              Meetings scheduled by prospects via your booking link
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {slug && (
              <div className="flex items-center gap-2 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 max-w-full">
                <span className="text-xs text-indigo-600 dark:text-indigo-400 font-mono truncate max-w-[200px] sm:max-w-[180px]">
                  outreachai.in/meet/{slug}
                </span>
                <button
                  onClick={copyLink}
                  className="flex-shrink-0 text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 transition-colors"
                  title="Copy link"
                  aria-label="Copy booking link"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                </button>
                <a
                  href={`/meet/${slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-shrink-0 text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-200 transition-colors"
                  title="Open booking page"
                  aria-label="Open booking page"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            )}

            <Link
              href="/settings#meeting"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 rounded-xl transition-colors"
            >
              <Settings className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
              Availability settings
            </Link>
          </div>
        </div>

        {/* No meeting page set up */}
        {!loading && !slug && (
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-8 text-center">
            <Calendar className="w-10 h-10 text-indigo-400 mx-auto mb-3" />
            <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-1">
              Set up your meeting page first
            </h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
              Create your booking page in Settings so prospects can schedule time with you.
            </p>
            <Link
              href="/settings#meeting"
              className="inline-block px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold rounded-lg transition-colors"
            >
              Go to Settings
            </Link>
          </div>
        )}

        {/* Tabs */}
        {slug && (
          <>
            <div className="flex gap-2 mb-4">
              {(['upcoming', 'past'] as const).map((t) => {
                const count = t === 'upcoming' ? upcomingBookings.length : pastBookings.length
                return (
                  <button
                    key={t}
                    onClick={() => setTab(t)}
                    className={`px-4 py-1.5 text-sm font-medium rounded-lg transition-colors capitalize inline-flex items-center gap-1.5 ${
                      tab === t
                        ? 'bg-indigo-600 text-white'
                        : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'
                    }`}
                  >
                    <span>{t}</span>
                    {count > 0 && (
                      <span
                        className={`text-xs px-1.5 py-0.5 rounded-full ${
                          tab === t
                            ? 'bg-indigo-500 text-white'
                            : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            {loading ? (
              <div className="flex justify-center py-12">
                <Loader2 className="w-6 h-6 text-indigo-500 animate-spin" />
              </div>
            ) : displayBookings.length === 0 ? (
              <div className="text-center py-12">
                <Calendar className="w-8 h-8 text-gray-300 dark:text-gray-700 mx-auto mb-2" />
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {tab === 'upcoming'
                    ? 'No upcoming bookings. Share your booking link to get started!'
                    : 'No past or cancelled bookings found.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {displayBookings.map((booking) => {
                  const canCancel =
                    booking.status === 'confirmed' && new Date(booking.startAt) > new Date()

                  return (
                    <div
                      key={booking.id}
                      className={`bg-white dark:bg-gray-900 border rounded-2xl p-4 transition-all ${
                        booking.status === 'cancelled'
                          ? 'border-gray-100 dark:border-gray-800 opacity-60'
                          : 'border-gray-200 dark:border-gray-800'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                        <div className="min-w-0">
                          <div className="flex items-center flex-wrap gap-2 mb-1.5">
                            <Clock className="w-4 h-4 text-indigo-500 flex-shrink-0" />
                            <span className="text-sm font-semibold text-gray-900 dark:text-white">
                              {formatBookingTime(booking.startAt, booking.endAt)}
                            </span>
                            {booking.status === 'cancelled' && (
                              <span className="text-xs bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-300 px-2 py-0.5 rounded-full font-medium border border-red-100 dark:border-red-800">
                                Cancelled
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                            {booking.guestName}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 mt-0.5 break-all">
                            <Mail className="w-3 h-3 flex-shrink-0" />
                            {booking.guestEmail}
                          </p>
                          {booking.notes && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 bg-gray-50 dark:bg-gray-800 px-3 py-2 rounded-lg italic">
                              &ldquo;{booking.notes}&rdquo;
                            </p>
                          )}
                        </div>

                        {canCancel && (
                          <button
                            onClick={() => cancelBooking(booking)}
                            disabled={cancellingId === booking.id}
                            className="self-start sm:self-auto flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
                            title="Cancel booking"
                          >
                            {cancellingId === booking.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <X className="w-3 h-3" />
                            )}
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}

                {tab === 'upcoming' && cancelledUpcomingCount > 0 && (
                  <p className="text-xs text-center text-gray-400 pt-2">
                    {cancelledUpcomingCount} cancelled booking
                    {cancelledUpcomingCount !== 1 ? 's' : ''} not shown. Switch to &ldquo;Past&rdquo; to see all.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  )
}
