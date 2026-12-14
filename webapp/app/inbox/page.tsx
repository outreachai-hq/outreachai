'use client'

import { Suspense, useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { HelpPanel } from '@/components/HelpPanel'
import { useToast } from '@/components/ToastProvider'
import { AddToPipelineButton } from '@/components/AddToPipelineButton'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useSnippetPicker } from '@/components/SnippetPicker'
import {
  RefreshCw,
  MessageSquare,
  MessageCircle,
  ExternalLink,
  Send,
  Sparkles,
  Inbox,
  Mail,
  Search,
  Link2,
  ArrowLeft,
  CheckCheck,
  Calendar,
  PanelRight,
  Phone,
  Users,
  X,
} from 'lucide-react'
import { useAiConfigured } from '@/components/NoAiProviderGate'
import { triggerExtensionAutopilot } from '@/lib/linkedinAutopilotClient'

// ─── Types ────────────────────────────────────────────────────────────────────

type ChannelFilter = 'all' | 'linkedin' | 'email' | 'whatsapp'
type StatusFilter = 'open' | 'done' | 'all'

interface Message {
  id: string
  direction: 'in' | 'out'
  body: string
  html?: string | null
  externalId?: string | null
  sentAt: string
}

interface ConversationSummary {
  id: string
  contactId?: string | null
  leadId?: string | null
  channel: 'email' | 'linkedin' | 'sms' | 'whatsapp'
  subject: string | null
  linkedinProfileId: string | null
  emailThreadKey: string | null
  smsPhone?: string | null
  participantName: string
  participantEmail: string | null
  participantUrl: string | null
  avatarUrl: string | null
  status: string
  unread: boolean
  labels: string[]
  lastMessageAt: string | null
  lastSenderIsMe: boolean
  syncedAt: string
  messages?: Message[] // last 1 from list, full when fetched by detail
}

const AVATAR_COLORS = [
  'bg-blue-500',
  'bg-violet-500',
  'bg-rose-500',
  'bg-emerald-500',
  'bg-amber-500',
  'bg-cyan-500',
]

// Fallback used only during the brief moment before the labels API returns —
// keeps the chip row from popping in empty on first render.
const FALLBACK_LABELS: { key: string; label: string; color: string }[] = [
  { key: 'interested',     label: 'Interested',     color: '#10b981' },
  { key: 'not_interested', label: 'Not interested', color: '#ef4444' },
  { key: 'out_of_office',  label: 'OOO',            color: '#f59e0b' },
  { key: 'favorite',       label: 'Favorite',       color: '#3b82f6' },
  { key: 'meeting_booked', label: 'Meeting',        color: '#8b5cf6' },
]

const SENTIMENT_FILTER_CHIPS: { key: string; label: string }[] = [
  { key: 'interested',     label: 'Interested' },
  { key: 'meeting_booked', label: 'Meeting booked' },
  { key: 'out_of_office',  label: 'Out of office' },
  { key: 'not_interested', label: 'Not interested' },
]

function isPhoneDigitsOnly(raw: string | null | undefined): boolean {
  if (!raw) return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.includes('@')) return false
  const digits = trimmed.replace(/\D/g, '')
  return digits.length >= 7 && /^[\d+\-\s().]+$/.test(trimmed)
}

function resolveParticipantContact(conv: ConversationSummary): {
  realEmail: string | null
  phoneDigits: string | null
  formattedPhone: string | null
} {
  const rawEmail = conv.participantEmail?.trim() || null
  const emailLooksLikePhone = isPhoneDigitsOnly(rawEmail)
  const realEmail = rawEmail && !emailLooksLikePhone && rawEmail.includes('@') ? rawEmail : null

  const rawPhone = conv.smsPhone?.trim() || (emailLooksLikePhone ? rawEmail : null)
  const digits = rawPhone ? rawPhone.replace(/\D/g, '') : ''
  const phoneDigits = digits.length >= 7 ? digits : null
  const formattedPhone = phoneDigits ? `+${phoneDigits}` : null

  return { realEmail, phoneDigits, formattedPhone }
}

function Avatar({ name, url, color, size = 'md' }: { name: string; url?: string | null; color: string; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-8 h-8 text-xs' : 'w-10 h-10 text-sm'
  if (url) return <img src={url} alt={name} className={`${dim} rounded-full object-cover flex-shrink-0`} />
  const initials = name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  return (
    <div className={`${dim} rounded-full flex items-center justify-center text-white font-bold flex-shrink-0 ${color}`}>
      {initials}
    </div>
  )
}

function formatTime(dateStr: string | null) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const now = new Date()
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24))
  if (diffDays === 0) return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return d.toLocaleDateString('en-US', { weekday: 'short' })
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function channelLabel(c: ConversationSummary['channel']) {
  if (c === 'linkedin') return 'LinkedIn'
  if (c === 'email') return 'Email'
  if (c === 'whatsapp') return 'WhatsApp'
  return c.toUpperCase()
}

function ChannelBadge({ channel }: { channel: ConversationSummary['channel'] }) {
  if (channel === 'linkedin') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950">
        <Link2 className="w-3 h-3" /> LinkedIn
      </span>
    )
  }
  if (channel === 'whatsapp') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-950">
        <MessageSquare className="w-3 h-3" /> WhatsApp
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950">
      <Mail className="w-3 h-3" /> Email
    </span>
  )
}

// ─── Page Content ─────────────────────────────────────────────────────────────

function InboxPageContent() {
  const { status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const aiConfigured = useAiConfigured({ allowBuiltInFallback: true })
  const { toast } = useToast()
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [selected, setSelected] = useState<ConversationSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [labelFilter, setLabelFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [replyText, setReplyText] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [waMeHandoffUrl, setWaMeHandoffUrl] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [markingRead, setMarkingRead] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [meetingSlug, setMeetingSlug] = useState<string | null>(null)
  const [showContext, setShowContext] = useState(false)
  const appliedDeepLinkRef = useRef<string | null>(null)
  const replyRef = useRef<HTMLTextAreaElement>(null)
  const snippetPicker = useSnippetPicker({ textareaRef: replyRef, value: replyText, onChange: setReplyText })

  // Plan 7 — user-defined labels (built-ins + custom). GET seeds built-ins.
  const [labels, setLabels] = useState<Array<{ key: string; label: string; color: string }>>(FALLBACK_LABELS)
  useEffect(() => {
    fetch('/api/conversation-labels')
      .then((r) => (r.ok ? r.json() : { labels: FALLBACK_LABELS }))
      .then((d) => { if (Array.isArray(d.labels) && d.labels.length > 0) setLabels(d.labels) })
      .catch(() => {})
  }, [])

  // Fetch user's booking link slug for quick insertion in replies
  useEffect(() => {
    fetch('/api/meetings/page')
      .then((r) => (r.ok ? r.json() : { page: null }))
      .then((d) => {
        if (d?.page?.slug) setMeetingSlug(d.page.slug)
      })
      .catch(() => {})
  }, [])

  const fetchList = useCallback(async () => {
    setLoading(true)
    const url = new URL('/api/conversations', window.location.origin)
    if (channelFilter !== 'all') url.searchParams.set('channel', channelFilter)
    if (statusFilter !== 'open') url.searchParams.set('status', statusFilter)
    if (labelFilter) url.searchParams.set('label', labelFilter)
    if (search.trim()) url.searchParams.set('q', search.trim())
    const res = await fetch(url.toString())
    if (res.ok) {
      const data = await res.json()
      setConversations(data.conversations ?? [])
    }
    setLoading(false)
  }, [channelFilter, statusFilter, labelFilter, search])

  const fetchDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/conversations/${id}`)
    if (res.ok) {
      const { conversation } = await res.json()
      setSelected(conversation)
    }
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') { router.replace('/login'); return }
    const t = setTimeout(() => fetchList(), 0)
    return () => clearTimeout(t)
  }, [status, fetchList, router])

  useEffect(() => {
    setReplyText('')
    setSendError(null)
    setWaMeHandoffUrl(null)
  }, [selected?.id])

  const handleSelect = useCallback(async (conv: ConversationSummary) => {
    setSelected(conv) // optimistic so the right pane swaps instantly
    if (conv.unread) {
      // mark as read
      setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, unread: false } : c)))
      fetch(`/api/conversations/${conv.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ unread: false }),
      }).catch(() => {})
    }
    await fetchDetail(conv.id)
  }, [fetchDetail])

  // Auto-select or filter conversation when arriving via deep link (?email=, ?leadId=, ?profileId=, ?name=)
  useEffect(() => {
    if (loading) return
    const qEmail = searchParams.get('email')?.trim() || ''
    const qLeadId = searchParams.get('leadId')?.trim() || ''
    const qProfileId = searchParams.get('profileId')?.trim() || ''
    const qName = searchParams.get('name')?.trim() || ''
    const key = `${qEmail}|${qLeadId}|${qProfileId}|${qName}`
    if (key === '|||' || appliedDeepLinkRef.current === key) return

    appliedDeepLinkRef.current = key

    const matchConversation = (list: ConversationSummary[]) =>
      list.find((c) => {
        if (qLeadId && (c.leadId === qLeadId || c.contactId === qLeadId || c.id === qLeadId)) {
          return true
        }
        if (qProfileId) {
          const lower = qProfileId.toLowerCase()
          if (
            (c.linkedinProfileId ?? '').toLowerCase() === lower ||
            c.leadId === qProfileId ||
            c.contactId === qProfileId ||
            (c.participantUrl ?? '').toLowerCase().includes(lower)
          ) {
            return true
          }
        }
        if (qEmail) {
          const lowerEmail = qEmail.toLowerCase()
          if (
            (c.participantEmail ?? '').toLowerCase() === lowerEmail ||
            (c.emailThreadKey ?? '').toLowerCase().includes(lowerEmail)
          ) {
            return true
          }
        }
        if (qName && c.participantName.toLowerCase().includes(qName.toLowerCase())) {
          return true
        }
        return false
      })

    const directMatch = matchConversation(conversations)
    if (directMatch) {
      void handleSelect(directMatch)
      return
    }

    // Check across all statuses (e.g. archived/done threads) before falling back to search filter
    fetch('/api/conversations?status=all')
      .then((r) => (r.ok ? r.json() : { conversations: [] }))
      .then((data) => {
        const allList: ConversationSummary[] = data.conversations ?? []
        const found = matchConversation(allList)
        if (found) {
          if (found.status !== 'open') setStatusFilter('all')
          void handleSelect(found)
        } else if (qEmail || qName) {
          setSearch(qEmail || qName)
        }
      })
      .catch(() => {
        if (qEmail || qName) setSearch(qEmail || qName)
      })
  }, [loading, conversations, searchParams, handleSelect])

  const handleSync = useCallback(async () => {
    setSyncing(true)
    await fetchList()
    setSyncing(false)
  }, [fetchList])

  const handleMarkDone = useCallback(async () => {
    if (!selected) return
    const target = selected
    setConversations((prev) => prev.filter((c) => c.id !== target.id))
    setSelected(null)
    try {
      const res = await fetch(`/api/conversations/${target.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'done' }),
      })
      if (res.ok) {
        toast({
          title: 'Marked as done',
          description: `Archived conversation with ${target.participantName}.`,
          variant: 'success',
        })
      } else {
        toast({ title: 'Failed to mark as done', variant: 'error' })
      }
    } catch {
      toast({ title: 'Failed to mark as done', variant: 'error' })
    }
  }, [selected, toast])

  const handleMarkAllRead = useCallback(async () => {
    setMarkingRead(true)
    const unread = conversations.filter((c) => c.unread)
    setConversations((prev) => prev.map((c) => ({ ...c, unread: false })))
    await Promise.all(
      unread.map((c) =>
        fetch(`/api/conversations/${c.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ unread: false }),
        }).catch(() => {})
      )
    )
    setMarkingRead(false)
    if (unread.length > 0) {
      toast({ title: `Marked ${unread.length} conversation${unread.length !== 1 ? 's' : ''} as read`, variant: 'success' })
    }
  }, [conversations, toast])

  const bulkPatch = useCallback(async (patch: Record<string, unknown>) => {
    const ids = [...selectedIds]
    setSelectedIds(new Set())
    if (patch.status === 'done') {
      setConversations((prev) => prev.filter((c) => !ids.includes(c.id)))
      if (selected && ids.includes(selected.id)) setSelected(null)
    }
    if (patch.unread === false) {
      setConversations((prev) => prev.map((c) => ids.includes(c.id) ? { ...c, unread: false } : c))
    }
    await Promise.all(ids.map((id) =>
      fetch(`/api/conversations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
    ))
    if (patch.status === 'done') {
      toast({ title: `Marked ${ids.length} conversation${ids.length !== 1 ? 's' : ''} as done`, variant: 'success' })
    } else if (patch.unread === false) {
      toast({ title: `Marked ${ids.length} conversation${ids.length !== 1 ? 's' : ''} as read`, variant: 'success' })
    }
  }, [selectedIds, selected, toast])

  const handleInsertBookingLink = useCallback(async () => {
    let slug = meetingSlug
    let resolvedUrl = slug ? `${typeof window !== 'undefined' ? window.location.origin : 'https://outreachai.in'}/meet/${slug}` : ''

    if (!slug) {
      try {
        const res = await fetch('/api/meetings/ensure', { method: 'POST' })
        if (res.ok) {
          const data = await res.json()
          if (data?.slug) {
            slug = data.slug
            setMeetingSlug(data.slug)
            resolvedUrl = data.url || `${window.location.origin}/meet/${data.slug}`
          }
        }
      } catch {
        // fallback toast below
      }
    }

    if (!resolvedUrl) {
      toast({
        title: 'No booking link configured',
        description: 'Set up your personal booking page in Bookings.',
        variant: 'info',
        action: {
          label: 'Open Bookings',
          onClick: () => router.push('/bookings'),
        },
      })
      return
    }
    const url = resolvedUrl
    const el = replyRef.current
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart
      const end = el.selectionEnd ?? start
      const before = replyText.slice(0, start)
      const after = replyText.slice(end)
      const needsLeadingSpace = before.length > 0 && !/\s$/.test(before)
      const needsTrailingSpace = after.length > 0 && !/^\s/.test(after)
      const insert = `${needsLeadingSpace ? ' ' : ''}${url}${needsTrailingSpace ? ' ' : ''}`
      const next = `${before}${insert}${after}`
      setReplyText(next)
      requestAnimationFrame(() => {
        el.focus()
        const pos = start + insert.length
        el.setSelectionRange(pos, pos)
      })
    } else {
      setReplyText((prev) => (prev.trim() ? `${prev.trimEnd()} ${url}` : url))
      requestAnimationFrame(() => replyRef.current?.focus())
    }
  }, [meetingSlug, replyText, router, toast])

  const handleAiSuggest = useCallback(async () => {
    if (!selected) return
    setAiLoading(true)
    try {
      let bookingUrl = meetingSlug
        ? `${typeof window !== 'undefined' ? window.location.origin : 'https://outreachai.in'}/meet/${meetingSlug}`
        : ''
      if (!bookingUrl) {
        const ens = await fetch('/api/meetings/ensure', { method: 'POST' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        if (ens?.slug) {
          setMeetingSlug(ens.slug)
          bookingUrl = ens.url || `${window.location.origin}/meet/${ens.slug}`
        }
      }

      const lastMessage = selected.messages?.[selected.messages.length - 1]?.body ?? ''
      const res = await fetch('/api/ai/suggest-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          participantName: selected.participantName,
          leadName: selected.participantName,
          channel: selected.channel,
          lastMessage,
          lastSenderIsMe: selected.lastSenderIsMe,
          context: bookingUrl
            ? `Reply warmly and naturally to continue the conversation, and if appropriate invite them to schedule a quick call here: ${bookingUrl}`
            : undefined,
          threadMessages: (selected.messages ?? []).slice(-6).map((m) => ({
            sender: m.direction === 'out' ? 'You' : selected.participantName,
            text: m.body,
          })),
        }),
      })
      if (res.ok) {
        const data = await res.json()
        setReplyText(data.suggestion ?? data.reply ?? '')
        replyRef.current?.focus()
      }
    } catch { /* ignore */ }
    setAiLoading(false)
  }, [selected, meetingSlug])

  const handleSend = useCallback(async () => {
    if (!replyText.trim() || !selected) return
    setSending(true)
    setSendError(null)
    try {
      const res = await fetch(`/api/conversations/${selected.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: replyText.trim() }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        const errMsg = data.error ?? `Send failed (${res.status})`
        setSendError(errMsg)
        toast({ title: 'Reply failed', description: errMsg, variant: 'error' })
      } else {
        const data = await res.json().catch(() => ({}))
        const bodySent = replyText.trim()
        setReplyText('')

        if (data?.fallbackMode === 'wa_me' && data?.waMeUrl) {
          setWaMeHandoffUrl(data.waMeUrl)
          try {
            window.open(data.waMeUrl, '_blank', 'noopener,noreferrer')
          } catch {}
          toast({
            title: 'Logged to Inbox — finish send in WhatsApp Web',
            description: `Pre-filled reply for ${selected.participantName}.`,
            variant: 'info',
            durationMs: 9000,
            action: {
              label: 'Open in WhatsApp Web →',
              onClick: () => {
                window.open(data.waMeUrl, '_blank', 'noopener,noreferrer')
              },
            },
          })
          await fetchDetail(selected.id)
          fetchList()
          return
        }

        setWaMeHandoffUrl(null)

        let autoDelivering = false
        if (selected.channel === 'linkedin' && selected.linkedinProfileId && data?.message?.externalId) {
          const handoff = await triggerExtensionAutopilot([
            {
              actionId: data.message.externalId,
              leadId: selected.leadId || '',
              name: selected.participantName,
              company: null,
              profileId: selected.linkedinProfileId,
              linkedinUrl: selected.participantUrl || `https://www.linkedin.com/in/${selected.linkedinProfileId}`,
              message: bodySent,
              actionType: 'chat_message',
            },
          ])
          autoDelivering = handoff.extensionStarted
        }

        toast({
          title: selected.channel === 'linkedin'
            ? autoDelivering
              ? 'Sending reply on LinkedIn…'
              : 'Reply queued'
            : 'Reply sent',
          description:
            selected.channel === 'linkedin'
              ? autoDelivering
                ? `Auto-delivering your reply to ${selected.participantName} on LinkedIn now.`
                : `Queued for Chrome Extension v1.6 to deliver to ${selected.participantName}.`
              : `Sent to ${selected.participantName}.`,
          variant: 'success',
        })
        // Re-fetch detail to pull the new outbound message
        await fetchDetail(selected.id)
        // And refresh the list snapshot
        fetchList()
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Send failed'
      setSendError(errMsg)
      toast({ title: 'Reply failed', description: errMsg, variant: 'error' })
    } finally {
      setSending(false)
    }
  }, [replyText, selected, fetchDetail, fetchList, toast])

  const toggleLabel = useCallback(async (labelKey: string) => {
    if (!selected) return
    const has = selected.labels.includes(labelKey)
    const action = has ? 'removeLabel' : 'addLabel'
    // Optimistic
    setSelected((prev) => prev && ({
      ...prev,
      labels: has ? prev.labels.filter((l) => l !== labelKey) : [...prev.labels, labelKey],
    }))
    setConversations((prev) => prev.map((c) => c.id === selected.id ? {
      ...c,
      labels: has ? c.labels.filter((l) => l !== labelKey) : [...c.labels, labelKey],
    } : c))
    fetch(`/api/conversations/${selected.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [action]: labelKey }),
    }).catch(() => {})
  }, [selected])

  if (status === 'loading' || loading) {
    return <div className="p-8 text-center text-gray-400 text-sm">Loading inbox…</div>
  }

  const filtered = conversations.filter((c) => {
    if (unreadOnly && !c.unread) return false
    if (labelFilter && !c.labels.includes(labelFilter)) return false
    if (!search) return true
    const q = search.toLowerCase()
    return (
      c.participantName.toLowerCase().includes(q) ||
      (c.participantEmail ?? '').toLowerCase().includes(q) ||
      (c.smsPhone ?? '').toLowerCase().includes(q) ||
      (c.subject ?? '').toLowerCase().includes(q) ||
      (c.messages?.[0]?.body ?? '').toLowerCase().includes(q)
    )
  })

  const unreadCount = conversations.filter((c) => c.unread).length
  const selectedColor = selected
    ? AVATAR_COLORS[Math.abs(selected.id.split('').reduce((h, ch) => h * 31 + ch.charCodeAt(0), 0)) % AVATAR_COLORS.length]
    : AVATAR_COLORS[0]

  const selectedContact = selected ? resolveParticipantContact(selected) : null
  const callHref = selected
    ? `/calls?${new URLSearchParams({
        ...(selectedContact?.formattedPhone ? { phone: selectedContact.formattedPhone } : {}),
        name: selected.participantName,
      }).toString()}`
    : '/calls'
  const whatsappHref = selectedContact?.phoneDigits
    ? `/whatsapp?phone=${encodeURIComponent(selectedContact.phoneDigits)}`
    : '/whatsapp'

  return (
    <div className="flex flex-col h-[calc(100vh-64px)] overflow-hidden">
      {/* Header */}
      <div className="px-4 md:px-6 py-3 md:py-4 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 flex-shrink-0">
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-bold text-gray-900 dark:text-white">Inbox</h1>
            {unreadCount > 0 && (
              <span className="bg-blue-600 text-white text-xs font-bold px-2 py-0.5 rounded-full">{unreadCount}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleMarkAllRead}
              disabled={markingRead || unreadCount === 0}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
            >
              <span className="hidden sm:inline">Mark all read</span>
              <span className="sm:hidden"><CheckCheck className="w-3.5 h-3.5" /></span>
            </button>
            <button
              onClick={handleSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
        {/* Filters row — scrollable on mobile */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {/* Status filter tabs */}
          <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-800 rounded-lg p-1 flex-shrink-0">
            {(['open', 'done', 'all'] as StatusFilter[]).map((key) => (
              <button
                key={key}
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors capitalize whitespace-nowrap ${
                  statusFilter === key
                    ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                {key === 'open' ? 'Open' : key === 'done' ? 'Done' : 'All'}
              </button>
            ))}
          </div>

          {/* Unread toggle chip */}
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            aria-pressed={unreadOnly}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap flex-shrink-0 ${
              unreadOnly
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${unreadOnly ? 'bg-white' : 'bg-blue-500'}`} />
            Unread
            {unreadCount > 0 && (
              <span className={`text-[10px] font-bold px-1.5 rounded-full ${unreadOnly ? 'bg-blue-500 text-white' : 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-300'}`}>
                {unreadCount}
              </span>
            )}
          </button>

          {/* Channel filter tabs */}
          <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-800 rounded-lg p-1 flex-shrink-0">
            {([
              { key: 'all' as const,       label: 'All',       Icon: null },
              { key: 'linkedin' as const,  label: 'LinkedIn',  Icon: Link2 },
              { key: 'email' as const,     label: 'Email',     Icon: Mail },
              { key: 'whatsapp' as const,  label: 'WhatsApp',  Icon: MessageSquare },
            ]).map(({ key, label, Icon }) => (
              <button
                key={key}
                onClick={() => setChannelFilter(key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  channelFilter === key
                    ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                {Icon && <Icon className="w-3 h-3" />}
                {label}
              </button>
            ))}
          </div>

          {/* Label / Sentiment filter chips */}
          <div className="flex items-center gap-1 flex-shrink-0 pl-1 border-l border-gray-200 dark:border-gray-700">
            {SENTIMENT_FILTER_CHIPS.map((chip) => {
              const active = labelFilter === chip.key
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setLabelFilter((prev) => (prev === chip.key ? null : chip.key))}
                  aria-pressed={active}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {/* Body: 2-column */}
      <div className="flex flex-1 overflow-hidden">
        {/* Conversation list */}
        <div className={`${selected ? 'hidden md:flex' : 'flex'} w-full md:w-[340px] flex-shrink-0 border-r border-gray-200 dark:border-gray-700 flex-col bg-white dark:bg-gray-900 overflow-hidden`}>
          {/* Bulk action bar */}
          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-blue-50 dark:bg-blue-950 border-b border-blue-200 dark:border-blue-800 flex-shrink-0">
              <span className="text-xs font-semibold text-blue-700 dark:text-blue-200 mr-1">{selectedIds.size} selected</span>
              <button
                onClick={() => bulkPatch({ unread: false })}
                className="text-xs font-medium text-blue-700 dark:text-blue-200 hover:underline"
              >
                Mark read
              </button>
              <button
                onClick={() => bulkPatch({ status: 'done' })}
                className="text-xs font-medium text-blue-700 dark:text-blue-200 hover:underline"
              >
                Mark done
              </button>
              <button
                onClick={() => setSelectedIds(new Set())}
                className="ml-auto text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                Clear
              </button>
            </div>
          )}

          <div className="px-3 py-2.5 border-b border-gray-100 dark:border-gray-800">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search conversations…"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center px-6 py-12">
                <MessageSquare className="w-8 h-8 text-gray-200 dark:text-gray-700 mb-2" />
                <p className="text-xs text-gray-400 dark:text-gray-500">
                  {conversations.length === 0
                    ? channelFilter === 'email'
                      ? 'No email replies yet. Run "Poll replies" on your IMAP-configured mailboxes to sync.'
                      : channelFilter === 'whatsapp'
                      ? 'No WhatsApp messages yet. Leads who reply to your WhatsApp sequence steps will appear here.'
                      : 'No conversations yet. Open LinkedIn messaging to sync.'
                    : 'No conversations match your current filters.'}
                </p>
              </div>
            ) : (
              <>
                {/* Select all row */}
                <div className="flex items-center gap-2 px-4 py-1.5 border-b border-gray-100 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/50">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && filtered.every((c) => selectedIds.has(c.id))}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedIds(new Set(filtered.map((c) => c.id)))
                      } else {
                        setSelectedIds(new Set())
                      }
                    }}
                    className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span className="text-[10px] text-gray-400 dark:text-gray-500">Select all</span>
                </div>

                {filtered.map((c, i) => {
                  const color = AVATAR_COLORS[i % AVATAR_COLORS.length]
                  const isSelected = selected?.id === c.id
                  const isChecked = selectedIds.has(c.id)
                  const previewBody = c.messages?.[0]?.body ?? c.subject ?? ''
                  const rowContact = c.channel === 'whatsapp' ? resolveParticipantContact(c) : null
                  return (
                    <div
                      key={c.id}
                      className={`group w-full flex items-center gap-2 px-3 min-h-16 py-2 text-left transition-colors border-l-2 ${
                        isSelected
                          ? 'bg-blue-50 dark:bg-blue-950 border-l-blue-500'
                          : 'border-l-transparent hover:bg-gray-50 dark:hover:bg-gray-800'
                      }`}
                    >
                      {/* Checkbox */}
                      <div
                        className={`flex-shrink-0 ${isChecked || selectedIds.size > 0 ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'} transition-opacity`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            e.stopPropagation()
                            setSelectedIds((prev) => {
                              const next = new Set(prev)
                              if (e.target.checked) next.add(c.id)
                              else next.delete(c.id)
                              return next
                            })
                          }}
                          className="w-3.5 h-3.5 rounded border-gray-300 text-blue-600 focus:ring-blue-600"
                        />
                      </div>

                      <button
                        className="flex-1 flex items-center gap-2 min-w-0"
                        onClick={() => handleSelect(c)}
                      >
                        <div className="relative flex-shrink-0">
                          <Avatar name={c.participantName} url={c.avatarUrl} color={color} size="sm" />
                          {c.unread && (
                            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-blue-500 rounded-full border border-white dark:border-gray-900" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 mb-0.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={`text-xs font-semibold truncate ${c.unread ? 'text-gray-900 dark:text-white' : 'text-gray-700 dark:text-gray-300'}`}>
                                {c.participantName}
                              </span>
                              {c.channel === 'whatsapp' && rowContact?.formattedPhone && c.participantName !== rowContact.formattedPhone && (
                                <span className="text-[10px] font-mono text-gray-500 dark:text-gray-400 flex-shrink-0">
                                  {rowContact.formattedPhone}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] text-gray-400 flex-shrink-0">{formatTime(c.lastMessageAt ?? c.syncedAt)}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <ChannelBadge channel={c.channel} />
                            <p className={`text-[11px] truncate flex-1 ${c.unread ? 'text-gray-700 dark:text-gray-200 font-medium' : 'text-gray-400 dark:text-gray-500'}`}>
                              {c.lastSenderIsMe ? 'You: ' : ''}{previewBody}
                            </p>
                          </div>
                        </div>
                      </button>
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </div>

        {/* Conversation detail */}
        <div className={`${selected ? 'flex' : 'hidden md:flex'} flex-1 flex-col overflow-hidden bg-gray-50 dark:bg-gray-950`}>
          {selected ? (
            <>
              {/* Conversation header */}
              <div className="flex flex-wrap items-center gap-2 md:gap-3 px-4 md:px-6 py-3 md:py-3.5 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
                <button
                  onClick={() => setSelected(null)}
                  className="md:hidden flex-shrink-0 -ml-1 p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                  aria-label="Back to conversations"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <Avatar name={selected.participantName} url={selected.avatarUrl} color={selectedColor} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-gray-900 dark:text-white truncate">{selected.participantName}</span>
                    <ChannelBadge channel={selected.channel} />
                    {selectedContact?.realEmail ? (
                      <a
                        href={`mailto:${selectedContact.realEmail}`}
                        className="text-[11px] text-gray-500 dark:text-gray-400 hover:text-blue-600 truncate hidden sm:inline"
                      >
                        {selectedContact.realEmail}
                      </a>
                    ) : selectedContact?.formattedPhone ? (
                      <a
                        href={`tel:${selectedContact.formattedPhone}`}
                        className="text-[11px] text-gray-500 dark:text-gray-400 hover:text-emerald-600 truncate hidden sm:inline"
                      >
                        Phone / WhatsApp: {selectedContact.formattedPhone}
                      </a>
                    ) : null}
                  </div>
                  {selected.subject && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">{selected.subject}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 flex-shrink-0 ml-auto">
                  <Link
                    href={callHref}
                    title="Open Calls dialer & log call"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg px-2.5 py-1.5 transition-colors flex-shrink-0"
                  >
                    <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span className="hidden sm:inline">Call</span>
                  </Link>
                  <Link
                    href={whatsappHref}
                    title="Open in WhatsApp Hub"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg px-2.5 py-1.5 transition-colors flex-shrink-0"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                    <span className="hidden sm:inline">WhatsApp</span>
                  </Link>
                  <AddToPipelineButton
                    key={`hdr-${selected.id}`}
                    contactId={selected.contactId ?? undefined}
                    contactName={selected.participantName}
                  />
                  <button
                    onClick={handleMarkDone}
                    title="Mark as done"
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800 border border-emerald-200 hover:border-emerald-300 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-900 rounded-lg px-2.5 sm:px-3 py-1.5 transition-colors flex-shrink-0"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Done</span>
                  </button>
                  {selected.participantUrl && selected.channel === 'linkedin' && (
                    <a
                      href={selected.participantUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hidden xl:inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 border border-blue-200 hover:border-blue-300 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950 dark:border-blue-800 dark:hover:bg-blue-900 rounded-lg px-3 py-1.5 transition-colors flex-shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open in LinkedIn
                    </a>
                  )}
                  <button
                    onClick={() => setShowContext((v) => !v)}
                    title={showContext ? 'Hide prospect context' : 'Show prospect context'}
                    aria-label="Toggle prospect context panel"
                    aria-pressed={showContext}
                    className={`inline-flex items-center gap-1.5 text-xs font-medium border rounded-lg px-2.5 py-1.5 transition-colors flex-shrink-0 ${
                      showContext
                        ? 'text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950'
                        : 'text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                    }`}
                  >
                    <PanelRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Conversation content + collapsible Prospect Context panel */}
              <div className="flex flex-1 min-h-0 overflow-hidden relative">
                {/* Main thread + composer column */}
                <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
                  {/* Label chips */}
                  <div className="flex items-center gap-1.5 flex-wrap px-4 md:px-6 py-2 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
                    {labels.map((l) => {
                      const active = selected.labels.includes(l.key)
                      return (
                        <button
                          key={l.key}
                          onClick={() => toggleLabel(l.key)}
                          style={active ? { backgroundColor: `${l.color}22`, color: l.color, borderColor: `${l.color}55` } : undefined}
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full border transition-colors ${
                            active
                              ? ''
                              : 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500 border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700'
                          }`}
                        >
                          {l.label}
                        </button>
                      )
                    })}
                  </div>

                  {/* Messages timeline */}
                  <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4 space-y-3">
                    {(selected.messages ?? []).length === 0 ? (
                      <div className="flex justify-center">
                        <span className="text-[11px] text-gray-400 dark:text-gray-500 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-full px-3 py-1">
                          No messages on file yet — sync to see history
                        </span>
                      </div>
                    ) : (
                      (selected.messages ?? []).map((m) => (
                        <div key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'} gap-2`}>
                          {m.direction === 'in' && (
                            <Avatar name={selected.participantName} url={selected.avatarUrl} color={selectedColor} size="sm" />
                          )}
                          <div
                            className={`max-w-[75%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                              m.direction === 'out'
                                ? 'bg-blue-600 text-white rounded-tr-sm'
                                : 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-700 rounded-tl-sm'
                            }`}
                          >
                            {m.body}
                            <div className={`mt-1 text-[10px] ${m.direction === 'out' ? 'text-blue-100' : 'text-gray-400'}`}>
                              {formatTime(m.sentAt)}
                            </div>
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Reply box */}
                  <div className="px-4 md:px-6 py-4 bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-700 flex-shrink-0">
                    {/* Channel-specific delivery hint */}
                    {selected.channel === 'linkedin' ? (
                      <div className="flex items-center gap-2 px-3 py-2 mb-3 bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 rounded-lg">
                        <Link2 className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" />
                        <p className="text-xs text-blue-700 dark:text-blue-200 font-medium">
                          Queued for the Chrome extension — it will deliver on your next LinkedIn page visit.
                        </p>
                      </div>
                    ) : selected.channel === 'email' ? (
                      <div className="flex items-center gap-2 px-3 py-2 mb-3 bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800 rounded-lg">
                        <Mail className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                        <p className="text-xs text-emerald-700 dark:text-emerald-200 font-medium">
                          Replies send via SMTP through your default mailbox.
                        </p>
                      </div>
                    ) : selected.channel === 'whatsapp' ? (
                      <div className="space-y-2 mb-3">
                        <div className="flex items-center gap-2 px-3 py-2 bg-green-50 dark:bg-green-950 border border-green-200 dark:border-green-800 rounded-lg">
                          <MessageSquare className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />
                          <p className="text-xs text-green-700 dark:text-green-200 font-medium">
                            Sends directly via OutreachAI&apos;s native WhatsApp engine (or opens 1-click WhatsApp Web handoff when QR is disconnected).
                          </p>
                        </div>
                        {waMeHandoffUrl && (
                          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-emerald-100/80 dark:bg-emerald-900/40 border border-emerald-300 dark:border-emerald-700 rounded-lg">
                            <span className="text-xs text-emerald-900 dark:text-emerald-100 font-medium">
                              Reply logged to Inbox &amp; WhatsApp Hub — click to finish sending:
                            </span>
                            <div className="flex items-center gap-2 flex-shrink-0">
                              <a
                                href={waMeHandoffUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-white bg-[#25D366] hover:bg-[#1ebe5d] px-2.5 py-1 rounded-md transition-colors"
                              >
                                Open in WhatsApp Web →
                              </a>
                              <button
                                type="button"
                                onClick={() => setWaMeHandoffUrl(null)}
                                aria-label="Dismiss WhatsApp Web link"
                                className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 p-0.5 rounded"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}
                    <div className="relative">
                      <textarea
                        ref={replyRef}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        onKeyDown={snippetPicker.handleKeyDown}
                        placeholder="Write a reply… (type / to insert a snippet)"
                        rows={3}
                        className="w-full px-3 py-2.5 text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                      />
                      {snippetPicker.popover}
                    </div>
                    {sendError && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{sendError}</p>}
                    <div className="flex items-center justify-between gap-2 mt-2 flex-wrap pr-14">
                      <button
                        type="button"
                        onClick={handleInsertBookingLink}
                        title={
                          meetingSlug
                            ? `Insert https://outreachai.in/meet/${meetingSlug}`
                            : 'Configure your booking link in Settings → Meeting link'
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg px-2.5 py-1.5 transition-colors"
                      >
                        <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        Insert booking link
                      </button>
                      <div className="flex items-center gap-2 ml-auto">
                        <button
                          onClick={handleAiSuggest}
                          disabled={aiLoading || aiConfigured === 'loading'}
                          title="Generate a personalized reply draft"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-600 hover:text-violet-700 border border-violet-200 hover:border-violet-300 bg-violet-50 hover:bg-violet-100 dark:bg-violet-950 dark:border-violet-800 dark:text-violet-400 rounded-lg px-3 py-1.5 transition-colors disabled:opacity-50"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {aiLoading ? 'Thinking…' : 'AI Suggest'}
                        </button>
                        <button
                          onClick={handleSend}
                          disabled={!replyText.trim() || sending}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-4 py-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {sending ? 'Sending…' : 'Send'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Collapsible right-hand Prospect Context panel */}
                {showContext && (
                  <aside className="absolute inset-y-0 right-0 z-20 w-full sm:w-80 lg:w-72 lg:static lg:z-auto flex flex-col border-l border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 overflow-y-auto shadow-xl lg:shadow-none flex-shrink-0">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-800">
                      <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Prospect Context
                      </span>
                      <button
                        onClick={() => setShowContext(false)}
                        aria-label="Close prospect context"
                        className="p-1 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="p-4 space-y-5">
                      {/* Identity */}
                      <div className="flex flex-col items-center text-center">
                        <Avatar name={selected.participantName} url={selected.avatarUrl} color={selectedColor} />
                        <h3 className="mt-2.5 text-sm font-bold text-gray-900 dark:text-white break-words">
                          {selected.participantName}
                        </h3>
                        {selectedContact?.realEmail && (
                          <a
                            href={`mailto:${selectedContact.realEmail}`}
                            className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 break-all"
                          >
                            {selectedContact.realEmail}
                          </a>
                        )}
                        {selectedContact?.formattedPhone && (
                          <a
                            href={`tel:${selectedContact.formattedPhone}`}
                            className="mt-0.5 text-xs text-gray-500 dark:text-gray-400 hover:text-emerald-600 dark:hover:text-emerald-400 break-all"
                          >
                            Phone / WhatsApp: {selectedContact.formattedPhone}
                          </a>
                        )}
                        <div className="mt-2">
                          <ChannelBadge channel={selected.channel} />
                        </div>
                      </div>

                      {/* Profile & details */}
                      <div className="space-y-2 pt-3 border-t border-gray-100 dark:border-gray-800">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Details
                        </p>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-gray-500 dark:text-gray-400">Channel</span>
                          <span className="font-medium text-gray-800 dark:text-gray-200">{channelLabel(selected.channel)}</span>
                        </div>
                        {selectedContact?.realEmail && (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-500 dark:text-gray-400 flex-shrink-0">Email</span>
                            <a
                              href={`mailto:${selectedContact.realEmail}`}
                              className="font-medium text-gray-800 dark:text-gray-200 hover:underline truncate"
                            >
                              {selectedContact.realEmail}
                            </a>
                          </div>
                        )}
                        {selectedContact?.formattedPhone && (
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-gray-500 dark:text-gray-400 flex-shrink-0">Phone / WhatsApp</span>
                            <a
                              href={`tel:${selectedContact.formattedPhone}`}
                              className="font-medium text-emerald-700 dark:text-emerald-400 hover:underline truncate"
                            >
                              {selectedContact.formattedPhone}
                            </a>
                          </div>
                        )}
                        {selected.participantUrl && (
                          <a
                            href={selected.participantUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center justify-center gap-1.5 w-full text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/40 rounded-lg px-3 py-1.5 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            View LinkedIn Profile
                          </a>
                        )}
                      </div>

                      {/* Active Labels */}
                      <div className="space-y-2 pt-3 border-t border-gray-100 dark:border-gray-800">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Active labels
                        </p>
                        {selected.labels.length === 0 ? (
                          <p className="text-xs text-gray-400 dark:text-gray-500">No labels applied yet.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {selected.labels.map((key) => {
                              const def = labels.find((l) => l.key === key)
                              const color = def?.color ?? '#6b7280'
                              return (
                                <span
                                  key={key}
                                  style={{ backgroundColor: `${color}22`, color, borderColor: `${color}55` }}
                                  className="text-[11px] font-medium px-2 py-0.5 rounded-full border"
                                >
                                  {def?.label ?? key}
                                </span>
                              )
                            })}
                          </div>
                        )}
                      </div>

                      {/* CRM Quick Actions */}
                      <div className="space-y-2.5 pt-3 border-t border-gray-100 dark:border-gray-800">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                          Quick actions
                        </p>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link
                            href={callHref}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md px-2.5 py-1.5 transition-colors"
                          >
                            <Phone className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            Call
                          </Link>
                          <Link
                            href={whatsappHref}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-md px-2.5 py-1.5 transition-colors"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                            WhatsApp
                          </Link>
                          <AddToPipelineButton
                            key={`ctx-${selected.id}`}
                            contactId={selected.contactId ?? undefined}
                            contactName={selected.participantName}
                          />
                          <Link
                            href="/contacts"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md px-2.5 py-1.5 transition-colors"
                          >
                            <Users className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
                            Contacts
                          </Link>
                        </div>
                      </div>
                    </div>
                  </aside>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-8">
              <div className="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mb-4">
                <Inbox className="w-8 h-8 text-gray-300 dark:text-gray-600" />
              </div>
              <p className="text-sm font-medium text-gray-500 dark:text-gray-400">Select a conversation to view messages</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                {conversations.length === 0
                  ? 'Sync from LinkedIn or poll email replies to get started'
                  : `${conversations.length} conversation${conversations.length !== 1 ? 's' : ''} available`}
              </p>
            </div>
          )}
        </div>
      </div>
      <HelpPanel
        title='Inbox'
        description='All replies from LinkedIn, email, and WhatsApp in one place. Reply, label, and manage conversations without switching apps.'
        sections={[
        { title: 'Unified inbox', content: "Every reply from every channel appears here — LinkedIn messages, email replies, WhatsApp messages. You don't need to check LinkedIn app or Gmail separately.", example: 'Anjali replies to your LinkedIn message → shows in Inbox under LinkedIn tab. Rajesh replies to your email → shows under Email tab. Both can be replied to from here.', tip: 'Use the "All" tab to see everything at once sorted by time.' },
        { title: 'Replying to messages', content: 'Click a conversation → type your reply → Send. For LinkedIn, it queues for the Chrome extension to deliver. Email sends via SMTP immediately. WhatsApp sends directly via OutreachAI’s native WhatsApp engine.', example: 'Anjali says "Interested, tell me more" on LinkedIn → click her conversation → type "Great! Are you free Thursday at 3pm for a quick call?" → Send → extension delivers it next time you open LinkedIn.' },
        { title: 'Labels and organisation', content: 'Click a label chip (Interested, Not Interested, OOO, Meeting Booked) to categorise conversations. Filter by label to see only interested leads.', example: 'Mark Anjali as "Interested" after she agrees to a call. Filter by Interested → you see all warm leads in one view.', tip: 'Labelling is how you build your pipeline. Every "Interested" label should become a CRM deal.' },
        { title: 'Mark as Done', content: 'Click "Done" to archive a conversation. It moves to the Done tab and stops showing in Open. Does not delete anything.', example: 'Rajesh says "Not the right time" → label as Not Interested → Mark Done → removed from your active view.', tip: 'Review Done conversations monthly — "Not the right time" leads from 3 months ago are worth following up again.' },
        ]}
      />
    </div>
  )
}

export default function InboxPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-gray-400 text-sm">Loading inbox…</div>}>
      <InboxPageContent />
    </Suspense>
  )
}
