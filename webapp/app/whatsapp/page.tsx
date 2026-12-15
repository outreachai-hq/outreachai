'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Ban,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  Loader2,
  Megaphone,
  MessageCircle,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  Shield,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  Webhook,
  X,
} from 'lucide-react'
import AppShell from '@/components/AppShell'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useSnippetPicker } from '@/components/SnippetPicker'
import { useToast } from '@/components/ToastProvider'
import WhatsAppMediaBar, { type WaAttachedMedia } from '@/components/WhatsAppMediaBar'
import { useLiveWaPairing } from '@/lib/whatsapp/useLiveWaPairing'
import { describeWhatsAppChatId } from '@/lib/whatsapp/phone'

interface WaPhone {
  phone_id: string
  org_phone: string | null
  phone_label?: string | null
  display_name?: string | null
  wa_state: string
  is_ready: boolean
  qr_code: string | null
  qr_code_data_url?: string | null
  pairing_code?: string | null
}

interface WaWorkerStatus {
  online: boolean
  mode: 'dedicated_worker' | 'serverless_fallback'
  worker: {
    workerId: string
    hostname: string
    pid: number
    connectedPhones: number
    processedCommands: number
    uptimeSec: number
    lastHeartbeatAt: string
  } | null
}

interface WaChatSummary {
  id: string
  chat_id: string
  org_phone: string
  chat_name: string
  chat_type: string
  status: string
  is_archived?: boolean
  assigned_to: string | null
  unread_count: number
  flag_count: number
  labels: Array<{ id: string; name: string; color: string }>
  last_message: string | null
  last_message_at: string
}

interface WaMessageItem {
  unique_id: string
  chat_id: string
  sender_phone: string
  sender_name: string | null
  body: string | null
  message_type?: string
  media_path?: string | null
  duration?: number | null
  timestamp: string
  from_me: boolean
  ack: number
}

interface WaScheduledItem {
  id: string
  chatId: string
  chat_id?: string
  orgPhone: string
  message: string
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  scheduledAt: string
  scheduled_at?: string
  status: string
  error?: string | null
  wa_me_url?: string | null
  waMeUrl?: string | null
}

interface WaLabelItem {
  id: string
  name: string
  color: string
}

interface WaTicketItem {
  id: string
  subject: string
  chatId: string | null
  status: string
  priority: string
  createdAt: string
}

interface WaWebhookItem {
  id: number
  url: string
  active: boolean
  createdAt: string
}

interface WaFaqItem {
  contextId: string
  question: string
  answer: string
}

interface WaOptOutItem {
  id: string
  phone: string
  reason?: string | null
  source?: string | null
  createdAt?: string
  created_at?: string
}

interface WaAnalytics {
  total_messages: number
  sent_messages: number
  received_messages: number
  total_chats: number
  open_tickets: number
  connected_phones: number
  pending_scheduled: number
  reply_rate_pct: number
}

interface WaBroadcastItem {
  id: string
  name: string
  status: string
  dailyCap: number
  minJitterSec: number
  maxJitterSec: number
  totalRecipients: number
  sentCount: number
  failedCount?: number
  skippedCount: number
  templateBody: string
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  createdAt: string
  nextPending: {
    id: string
    phone: string
    recipientName: string | null
    company: string | null
    renderedMessage: string
    waMeUrl: string
  } | null
}

interface LeadListOption {
  id: string
  name: string
  leadCount: number
}

const STARTER_QUICK_REPLIES = [
  {
    slash: '/intro',
    body: 'Hi {{firstName}}! Saw your work at {{company}} — open to a quick 15-min walkthrough this week?',
  },
  {
    slash: '/booking',
    body: 'Happy to connect! Grab any 20-min slot that suits you best here: https://outreachai.in/booked',
  },
  {
    slash: '/followup',
    body: 'Hi {{firstName}}, circling back briefly — should I hold a slot for Thursday afternoon or circle back next month?',
  },
]

function extractDigits(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw.replace(/@.+$/, '').replace(/\D/g, '')
}

type HubTab = 'chats' | 'broadcasts' | 'phones' | 'scheduled' | 'ai' | 'ops'

export default function WhatsAppHubPage() {
  const { toast } = useToast()
  const confirm = useConfirm()
  const [tab, setTab] = useState<HubTab>('chats')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)

  const [analytics, setAnalytics] = useState<WaAnalytics | null>(null)
  const [workerStatus, setWorkerStatus] = useState<WaWorkerStatus | null>(null)
  const [showWorkerDrawer, setShowWorkerDrawer] = useState(false)
  const [phones, setPhones] = useState<WaPhone[]>([])
  const [newPhoneLabel, setNewPhoneLabel] = useState('')
  const [qrByPhone, setQrByPhone] = useState<Record<string, string>>({})
  const [pairingPhoneId, setPairingPhoneId] = useState<string | null>(null)
  const [pairingNumber, setPairingNumber] = useState('')
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [pairingError, setPairingError] = useState<string | null>(null)

  // Chats & Quick Send
  const [chats, setChats] = useState<WaChatSummary[]>([])
  const [chatSearch, setChatSearch] = useState('')
  const [chatLabelFilter, setChatLabelFilter] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WaMessageItem[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [toPhoneInput, setToPhoneInput] = useState('')
  const [composeText, setComposeText] = useState('')
  const [chatMedia, setChatMedia] = useState<WaAttachedMedia | null>(null)
  const [waMeFallbackBanner, setWaMeFallbackBanner] = useState<{
    url: string
    phone: string
    blocked: boolean
  } | null>(null)
  const [quickTicketOpen, setQuickTicketOpen] = useState(false)
  const [quickTicketSubject, setQuickTicketSubject] = useState('')
  const [quickTicketPriority, setQuickTicketPriority] = useState('medium')

  // Scheduled
  const [scheduled, setScheduled] = useState<WaScheduledItem[]>([])
  const [schedPhone, setSchedPhone] = useState('')
  const [schedBody, setSchedBody] = useState('')
  const [schedWhen, setSchedWhen] = useState('')
  const [schedMinLocal] = useState(() => {
    const now = new Date()
    return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
  })
  const [schedMedia, setSchedMedia] = useState<WaAttachedMedia | null>(null)
  const localTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    } catch {
      return 'UTC'
    }
  }, [])

  // AI Auto-Responder & FAQs
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiNickname, setAiNickname] = useState('AI Sales Assistant')
  const [aiInstructions, setAiInstructions] = useState('')
  const [aiArchetype, setAiArchetype] = useState('professional')
  const [aiDelaySeconds, setAiDelaySeconds] = useState(2)
  const [faqs, setFaqs] = useState<WaFaqItem[]>([])
  const [faqQ, setFaqQ] = useState('')
  const [faqA, setFaqA] = useState('')
  const [editingFaqId, setEditingFaqId] = useState<string | null>(null)
  const [editFaqQ, setEditFaqQ] = useState('')
  const [editFaqA, setEditFaqA] = useState('')
  const [testPrompt, setTestPrompt] = useState('Hi, what are your pricing plans?')
  const [testReply, setTestReply] = useState<string | null>(null)

  // Ops: Labels, Tickets, Webhooks
  const [labels, setLabels] = useState<WaLabelItem[]>([])
  const [newLabelName, setNewLabelName] = useState('')
  const [newLabelColor, setNewLabelColor] = useState('#25D366')
  const [tickets, setTickets] = useState<WaTicketItem[]>([])
  const [newTicketSubject, setNewTicketSubject] = useState('')
  const [newTicketPriority, setNewTicketPriority] = useState('medium')
  const [newTicketChatId, setNewTicketChatId] = useState('')
  const [webhooks, setWebhooks] = useState<WaWebhookItem[]>([])
  const [newWebhookUrl, setNewWebhookUrl] = useState('')
  const [signingKey, setSigningKey] = useState<string | null>(null)

  // Broadcasts, Anti-Ban Drip & STOP Opt-Outs
  const [broadcasts, setBroadcasts] = useState<WaBroadcastItem[]>([])
  const [leadLists, setLeadLists] = useState<LeadListOption[]>([])
  const [bcastName, setBcastName] = useState('Q1 Decision-Maker WhatsApp Drip')
  const [bcastListId, setBcastListId] = useState('')
  const [bcastManualCsv, setBcastManualCsv] = useState('')
  const [bcastDailyCap, setBcastDailyCap] = useState(50)
  const [bcastTemplate, setBcastTemplate] = useState(
    'Hi {{firstName}}! Quick note regarding {{company}} — open to a 15-min treasury automation walkthrough this week? (Reply STOP to opt out)',
  )
  const [bcastMedia, setBcastMedia] = useState<WaAttachedMedia | null>(null)
  const [optOuts, setOptOuts] = useState<WaOptOutItem[]>([])
  const [optOutPhone, setOptOutPhone] = useState('')
  const [optOutReason, setOptOutReason] = useState('Manual opt-out')

  const toPhoneInputRef = useRef<HTMLInputElement | null>(null)
  const chatComposeRef = useRef<HTMLTextAreaElement | null>(null)
  const bcastComposeRef = useRef<HTMLTextAreaElement | null>(null)
  const loadHubSeqRef = useRef(0)
  const loadMsgsSeqRef = useRef(0)

  const activeChat = useMemo(
    () => (selectedChatId ? chats.find((c) => c.chat_id === selectedChatId) ?? null : null),
    [chats, selectedChatId],
  )

  const resolveActiveContactFirstName = useCallback((): string => {
    const rawChatName = activeChat?.chat_name?.trim() || ''
    if (rawChatName && !/^\+?\d[\d\s()-]*$/.test(rawChatName)) {
      const first = rawChatName.split(/\s+/)[0]?.trim()
      if (first) return first
    }
    const inboundNamed = messages.find(
      (m) => !m.from_me && m.sender_name && !/^\+?\d[\d\s()-]*$/.test(m.sender_name.trim()),
    )
    if (inboundNamed?.sender_name) {
      const first = inboundNamed.sender_name.trim().split(/\s+/)[0]?.trim()
      if (first) return first
    }
    return 'there'
  }, [activeChat, messages])

  const interpolateChatTemplate = useCallback(
    (rawBody: string): string => {
      const firstName = resolveActiveContactFirstName()
      return rawBody
        .replace(/\{\{\s*firstName\s*\}\}/gi, firstName)
        .replace(/\{\{\s*company\s*\}\}/gi, 'your team')
    },
    [resolveActiveContactFirstName],
  )

  const chatSnippetPicker = useSnippetPicker({
    textareaRef: chatComposeRef,
    value: composeText,
    onChange: setComposeText,
    transformSnippetBody: interpolateChatTemplate,
  })
  const bcastSnippetPicker = useSnippetPicker({
    textareaRef: bcastComposeRef,
    value: bcastTemplate,
    onChange: setBcastTemplate,
  })

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase()
    const qDigits = q.replace(/\D/g, '')
    return chats.filter((c) => {
      const isArchived = Boolean(c.is_archived) || c.status === 'archived'
      if (!showArchived && isArchived) return false
      if (chatLabelFilter && !(c.labels ?? []).some((l) => l.id === chatLabelFilter)) {
        return false
      }
      if (!q) return true
      const nameMatch = (c.chat_name || '').toLowerCase().includes(q)
      const msgMatch = (c.last_message || '').toLowerCase().includes(q)
      const chatDigits = extractDigits(c.chat_id)
      const phoneMatch = qDigits ? chatDigits.includes(qDigits) : c.chat_id.toLowerCase().includes(q)
      return nameMatch || msgMatch || phoneMatch
    })
  }, [chats, chatSearch, chatLabelFilter, showArchived])

  const loadHub = useCallback(async () => {
    const seq = ++loadHubSeqRef.current
    try {
      const noStore: RequestInit = { cache: 'no-store' }
      const [
        anRes,
        phRes,
        chRes,
        scRes,
        aiRes,
        kbRes,
        lbRes,
        tkRes,
        whRes,
        skRes,
        bcRes,
        llRes,
        wkRes,
        ooRes,
      ] = await Promise.all([
        fetch('/api/v2/wa/api/analytics', noStore),
        fetch('/api/settings/whatsapp/phone', noStore),
        fetch('/api/v2/wa/api/chats?include_archived=true', noStore),
        fetch('/api/v2/wa/api/scheduled', noStore),
        fetch('/api/v2/wa/api/ai-agent', noStore),
        fetch('/api/v2/wa/v1/knowledge-base', noStore),
        fetch('/api/v2/wa/api/labels', noStore),
        fetch('/api/v2/wa/api/tickets', noStore),
        fetch('/api/v2/wa/api/webhooks', noStore),
        fetch('/api/v2/wa/api/webhooks/signing-key', noStore),
        fetch('/api/v2/wa/api/broadcasts', noStore),
        fetch('/api/lead-lists', noStore),
        fetch('/api/v2/wa/worker-status', noStore),
        fetch('/api/v2/wa/api/opt-outs', noStore).catch(() => null),
      ])

      // Discard out-of-order responses when a newer mutation or loadHub() has started
      if (seq !== loadHubSeqRef.current) return

      const [anJ, phJ, chJ, scJ, aiJ, kbJ, lbJ, tkJ, whJ, skJ, bcJ, llJ, wkJ, ooJ] =
        await Promise.all([
          anRes.ok ? anRes.json().catch(() => null) : null,
          phRes.ok ? phRes.json().catch(() => null) : null,
          chRes.ok ? chRes.json().catch(() => null) : null,
          scRes.ok ? scRes.json().catch(() => null) : null,
          aiRes.ok ? aiRes.json().catch(() => null) : null,
          kbRes.ok ? kbRes.json().catch(() => null) : null,
          lbRes.ok ? lbRes.json().catch(() => null) : null,
          tkRes.ok ? tkRes.json().catch(() => null) : null,
          whRes.ok ? whRes.json().catch(() => null) : null,
          skRes.ok ? skRes.json().catch(() => null) : null,
          bcRes.ok ? bcRes.json().catch(() => null) : null,
          llRes.ok ? llRes.json().catch(() => null) : null,
          wkRes.ok ? wkRes.json().catch(() => null) : null,
          ooRes && ooRes.ok ? ooRes.json().catch(() => null) : null,
        ])

      if (seq !== loadHubSeqRef.current) return

      if (anJ) setAnalytics(anJ.data ?? null)
      if (phJ) setPhones(Array.isArray(phJ) ? phJ : (phJ.data ?? []))
      if (chJ) {
        const list: WaChatSummary[] = chJ.data?.chats ?? []
        setChats(list)
        const queryPhone =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('phone')?.replace(/\D/g, '') ?? ''
            : ''
        if (queryPhone) {
          const matched = list.find((c) => c.chat_id.replace(/\D/g, '').includes(queryPhone))
          if (matched) {
            setSelectedChatId((prev) => prev ?? matched.chat_id)
          } else {
            setToPhoneInput((prev) => prev || queryPhone)
          }
        } else {
          const firstNonArchived = list.find(
            (c) => !c.is_archived && c.status !== 'archived',
          )
          setSelectedChatId((prev) =>
            prev === undefined ? (firstNonArchived?.chat_id ?? null) : prev,
          )
        }
      }
      if (scJ) setScheduled(scJ.data ?? [])
      if (aiJ?.data) {
        setAiEnabled(Boolean(aiJ.data.enabled))
        setAiNickname(aiJ.data.nickname || 'AI Sales Assistant')
        setAiInstructions(aiJ.data.instructions || '')
        if (aiJ.data.archetype) setAiArchetype(aiJ.data.archetype)
        if (typeof aiJ.data.delaySeconds === 'number') setAiDelaySeconds(aiJ.data.delaySeconds)
      }
      if (kbJ) setFaqs(kbJ.data ?? [])
      if (lbJ) setLabels(lbJ.data ?? [])
      if (tkJ) setTickets(tkJ.data ?? [])
      if (whJ) setWebhooks(whJ.data ?? [])
      if (skJ) setSigningKey(skJ.data?.signing_key ?? null)
      if (bcJ) setBroadcasts(bcJ.data ?? [])
      if (Array.isArray(llJ)) setLeadLists(llJ)
      if (wkJ) setWorkerStatus(wkJ.data ?? null)
      if (ooJ) {
        const list = Array.isArray(ooJ.data)
          ? ooJ.data
          : Array.isArray(ooJ.data?.optOuts)
            ? ooJ.data.optOuts
            : Array.isArray(ooJ.optOuts)
              ? ooJ.optOuts
              : []
        setOptOuts(list)
      }
    } finally {
      if (seq === loadHubSeqRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void loadHub()
  }, [loadHub])

  const loadChatMessages = useCallback(async (chatId: string) => {
    const mSeq = ++loadMsgsSeqRef.current
    setMessagesLoading(true)
    try {
      const res = await fetch(
        `/api/v2/wa/v1/messages?chat_id=${encodeURIComponent(chatId)}&limit=100`,
        { cache: 'no-store' },
      )
      if (!res.ok || mSeq !== loadMsgsSeqRef.current) return
      const j = await res.json()
      if (mSeq !== loadMsgsSeqRef.current) return
      const list: WaMessageItem[] = j.data?.messages ?? []
      setMessages([...list].reverse())
    } finally {
      if (mSeq === loadMsgsSeqRef.current) {
        setMessagesLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (selectedChatId) {
      setMessages([])
      void loadChatMessages(selectedChatId)
    }
  }, [selectedChatId, loadChatMessages])

  // Smart Send (Connected Baileys socket / 24/7 Worker Bus OR automatic 1-Click wa.me fallback)
  async function handleSmartSend(e: React.FormEvent) {
    e.preventDefault()
    const target = (selectedChatId || toPhoneInput).trim()
    if (!target || (!composeText.trim() && !chatMedia)) {
      toast({
        title: 'Recipient & message required',
        description: 'Enter a recipient phone number (with country code) and message or attachment.',
        variant: 'error',
      })
      return
    }

    setBusy('send')
    try {
      const res = await fetch('/api/v2/wa/smart-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toPhone: target,
          message: composeText,
          mediaUrl: chatMedia?.mediaUrl ?? null,
          mediaType: chatMedia?.mediaType ?? null,
          mediaFilename: chatMedia?.mediaFilename ?? null,
          durationSec: chatMedia?.durationSec ?? null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast({
          title: 'WhatsApp error',
          description: json.message || 'Could not send message',
          variant: 'error',
        })
        return
      }

      const payload = json.data
      const upsertOptimisticChat = (cid: string, msgText: string) => {
        if (!cid) return
        const nowIso = new Date().toISOString()
        setChats((prev) => {
          if (prev.some((c) => c.chat_id === cid)) {
            return prev.map((c) =>
              c.chat_id === cid
                ? { ...c, last_message: msgText || c.last_message, last_message_at: nowIso }
                : c,
            )
          }
          const nextEntry: WaChatSummary = {
            id: cid,
            chat_id: cid,
            org_phone: 'default',
            chat_name: cid.replace(/@.+$/, ''),
            chat_type: 'user',
            status: 'open',
            is_archived: false,
            assigned_to: null,
            unread_count: 0,
            flag_count: 0,
            labels: [],
            last_message: msgText || null,
            last_message_at: nowIso,
          }
          return [nextEntry, ...prev]
        })
      }

      if (payload.ok) {
        setWaMeFallbackBanner(null)
        toast({
          title: 'WhatsApp Sent Automatically!',
          description: `Delivered via ${payload.mode === 'baileys_embedded' ? 'connected QR session' : 'WhatsApp gateway'}.`,
          variant: 'success',
        })
        const sentText = composeText
        setComposeText('')
        setChatMedia(null)
        upsertOptimisticChat(payload.chatId, sentText)
        setSelectedChatId(payload.chatId)
        await loadHub()
        await loadChatMessages(payload.chatId)
        return
      }

      // No wa.me link: the number is not on WhatsApp, opted out, or a chat with no phone number.
      if (!payload.waMeUrl) {
        toast({
          title: 'WhatsApp message not sent',
          description: payload.reason || payload.error || 'This recipient cannot be reached on WhatsApp.',
          variant: 'error',
        })
        return
      }

      // Popup-blocker safe wa.me fallback when no live QR socket is active
      if (payload.waMeUrl) {
        const win = window.open(payload.waMeUrl, '_blank', 'noopener,noreferrer')
        const blocked = !win
        setWaMeFallbackBanner({
          url: payload.waMeUrl,
          phone: payload.cleanPhone || extractDigits(target),
          blocked,
        })
        await fetch('/api/v2/wa/record-manual-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toPhone: payload.cleanPhone,
            message: composeText,
            mediaUrl: chatMedia?.mediaUrl ?? null,
            mediaType: chatMedia?.mediaType ?? null,
            mediaFilename: chatMedia?.mediaFilename ?? null,
            durationSec: chatMedia?.durationSec ?? null,
          }),
        })
        toast({
          title: blocked ? 'Message Logged — Click Banner to Open WhatsApp!' : 'Opened in WhatsApp & Logged!',
          description: blocked
            ? 'Browser blocked the popup — click "Open in WhatsApp Web →" in the banner above the composer.'
            : 'No live QR phone socket active — opened pre-filled in WhatsApp Web/App and recorded in chat history.',
          variant: 'success',
        })
        const sentText = composeText
        setComposeText('')
        setChatMedia(null)
        upsertOptimisticChat(payload.chatId, sentText)
        setSelectedChatId(payload.chatId)
        await loadHub()
        await loadChatMessages(payload.chatId)
      }
    } finally {
      setBusy(null)
    }
  }

  function handleStartNewMessage() {
    setSelectedChatId(null)
    setQuickTicketOpen(false)
    requestAnimationFrame(() => {
      setTimeout(() => {
        toPhoneInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        toPhoneInputRef.current?.focus()
      }, 30)
    })
  }

  async function handleAssignChatLabel(chatId: string, labelId: string) {
    if (!labelId) return
    ++loadHubSeqRef.current
    const matchedLabel = labels.find((l) => l.id === labelId)
    if (matchedLabel) {
      setChats((prev) => {
        if (!prev.some((c) => c.chat_id === chatId)) {
          return [
            {
              id: chatId,
              chat_id: chatId,
              org_phone: 'default',
              chat_name: chatId.replace(/@.+$/, ''),
              chat_type: 'user',
              status: 'open',
              is_archived: false,
              assigned_to: null,
              unread_count: 0,
              flag_count: 0,
              labels: [matchedLabel],
              last_message: null,
              last_message_at: new Date().toISOString(),
            },
            ...prev,
          ]
        }
        return prev.map((c) =>
          c.chat_id === chatId && !(c.labels ?? []).some((l) => l.id === labelId)
            ? { ...c, labels: [...(c.labels ?? []), matchedLabel] }
            : c,
        )
      })
    }
    const res = await fetch(`/api/v2/wa/api/chats/${encodeURIComponent(chatId)}/labels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label_id: labelId }),
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      toast({ title: 'Could not assign label', description: j.message || 'Try again.', variant: 'error' })
      await loadHub()
      return
    }
    toast({ title: 'Label assigned', variant: 'success' })
    await loadHub()
  }

  async function handleRemoveChatLabel(chatId: string, labelId: string) {
    ++loadHubSeqRef.current
    setChats((prev) =>
      prev.map((c) =>
        c.chat_id === chatId
          ? { ...c, labels: (c.labels ?? []).filter((l) => l.id !== labelId) }
          : c,
      ),
    )
    const res = await fetch(
      `/api/v2/wa/api/chats/${encodeURIComponent(chatId)}/labels/${encodeURIComponent(labelId)}`,
      { method: 'DELETE' },
    )
    if (!res.ok) {
      toast({ title: 'Could not remove label', variant: 'error' })
      await loadHub()
      return
    }
    await loadHub()
  }

  async function handleToggleArchiveChat(chat: WaChatSummary) {
    const currentlyArchived = Boolean(chat.is_archived) || chat.status === 'archived'
    const nextArchived = !currentlyArchived
    setBusy(`arch_${chat.chat_id}`)
    try {
      ++loadHubSeqRef.current
      let res = await fetch(`/api/v2/wa/api/chats/${encodeURIComponent(chat.chat_id)}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_archived: nextArchived }),
      })
      if (res.status === 404) {
        res = await fetch(`/api/v2/wa/persistence/chats/${encodeURIComponent(chat.chat_id)}/archive`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_archived: nextArchived }),
        })
      }
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({ title: 'Archive failed', description: j.message || 'Could not update thread', variant: 'error' })
        return
      }
      setChats((prev) =>
        prev.map((c) =>
          c.chat_id === chat.chat_id
            ? { ...c, is_archived: nextArchived, status: nextArchived ? 'archived' : 'open' }
            : c,
        ),
      )
      const archDigits = extractDigits(chat.chat_id)
      if (nextArchived) {
        setWaMeFallbackBanner((prev) => (prev?.phone === archDigits ? null : prev))
      }
      if (nextArchived && !showArchived && selectedChatId === chat.chat_id) {
        setSelectedChatId(null)
      }
      toast({
        title: nextArchived ? 'Thread Archived' : 'Thread Unarchived',
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleDeleteChat(chatId: string) {
    const ok = await confirm({
      title: 'Delete WhatsApp thread?',
      description: `Delete conversation with +${extractDigits(chatId) || chatId} and its message history? This cannot be undone.`,
      confirmLabel: 'Delete Thread',
      variant: 'danger',
    })
    if (!ok) return
    setBusy(`del_chat_${chatId}`)
    try {
      ++loadHubSeqRef.current
      const res = await fetch(`/api/v2/wa/api/chats/${encodeURIComponent(chatId)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({ title: 'Could not delete thread', description: j.message || 'Try again.', variant: 'error' })
        return
      }
      const delDigits = extractDigits(chatId)
      setWaMeFallbackBanner((prev) => (prev?.phone === delDigits ? null : prev))
      setChats((prev) => prev.filter((c) => c.chat_id !== chatId))
      if (selectedChatId === chatId) {
        setSelectedChatId(null)
        setMessages([])
      }
      toast({ title: 'WhatsApp thread deleted', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleQuickCreateTicket(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedChatId || !quickTicketSubject.trim()) return
    setBusy('quick_ticket')
    try {
      const res = await fetch('/api/v2/wa/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: quickTicketSubject.trim(),
          chat_id: selectedChatId,
          priority: quickTicketPriority,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Could not create ticket', description: j.message || 'Try again.', variant: 'error' })
        return
      }
      setQuickTicketSubject('')
      setQuickTicketOpen(false)
      toast({
        title: 'Support Ticket Created',
        description: `Linked to +${extractDigits(selectedChatId) || selectedChatId}.`,
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  const livePair = useLiveWaPairing({
    onQr: (phoneId, dataUrl) => {
      setQrByPhone((prev) => ({ ...prev, [phoneId]: dataUrl }))
    },
    onPairingCode: (code) => {
      setPairingCode(code)
      setPairingError(null)
    },
    onConnected: ({ orgPhone }) => {
      toast({
        title: 'WhatsApp Device Connected!',
        description: orgPhone
          ? `+${orgPhone} is linked & ready for automatic outreach.`
          : 'WhatsApp multi-device session is now connected.',
        variant: 'success',
      })
      setPairingPhoneId(null)
      setPairingCode(null)
      setPairingError(null)
      void loadHub()
    },
  })

  async function handleAddPhone() {
    setBusy('add_phone')
    try {
      const res = await fetch('/api/settings/whatsapp/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          phoneLabel: newPhoneLabel.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Could not create phone slot', description: json.error, variant: 'error' })
        return
      }
      const created: WaPhone | undefined = json.data
      if (created?.qr_code_data_url) {
        setQrByPhone((prev) => ({ ...prev, [created.phone_id]: created.qr_code_data_url! }))
      }
      setNewPhoneLabel('')
      toast({
        title: 'WhatsApp Session Created',
        description: 'Live QR code active — scan from WhatsApp → Linked Devices → Link a Device.',
        variant: 'success',
      })
      await loadHub()
      if (created?.phone_id && !created.is_ready) {
        livePair.startQrStream(created.phone_id)
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleFetchQr(phoneId: string) {
    setPairingPhoneId((prev) => (prev === phoneId ? null : prev))
    livePair.startQrStream(phoneId)
  }

  async function handleRequestPairing(phoneId: string) {
    if (!pairingNumber.trim()) {
      setPairingError('Enter your WhatsApp phone number including country code (e.g. 919876543210).')
      return
    }
    setPairingError(null)
    setPairingCode(null)
    livePair.startPairingStream(phoneId, pairingNumber.trim())
  }

  async function handlePhoneAction(action: 'restart' | 'reset' | 'delete', phoneId: string) {
    setBusy(`${action}_${phoneId}`)
    try {
      ++loadHubSeqRef.current
      if (livePair.activePhoneId === phoneId || action === 'delete') {
        livePair.stopStream()
      }
      if (action === 'delete') {
        setPhones((prev) => prev.filter((p) => p.phone_id !== phoneId))
        setQrByPhone((prev) => {
          const next = { ...prev }
          delete next[phoneId]
          return next
        })
      }
      const res = await fetch('/api/settings/whatsapp/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, phone: phoneId }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({ title: `Phone ${action} failed`, description: j.error || 'Try again.', variant: 'error' })
      }
      await loadHub()
      if (res.ok && (action === 'restart' || action === 'reset')) {
        livePair.startQrStream(phoneId)
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleFlagMessage(uniqueId: string) {
    await fetch('/api/v2/wa/persistence/flags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_id: uniqueId, flag_type: 'follow_up' }),
    })
    toast({ title: 'Message Flagged', description: 'Marked for follow-up.', variant: 'success' })
    await loadHub()
  }

  async function handleCreateScheduled(e: React.FormEvent) {
    e.preventDefault()
    if (!schedPhone.trim() || (!schedBody.trim() && !schedMedia) || !schedWhen) return
    setBusy('sched')
    try {
      const res = await fetch('/api/v2/wa/api/scheduled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: schedPhone.trim(),
          message: schedBody.trim(),
          scheduled_at: new Date(schedWhen).toISOString(),
          mediaUrl: schedMedia?.mediaUrl ?? null,
          mediaType: schedMedia?.mediaType ?? null,
          mediaFilename: schedMedia?.mediaFilename ?? null,
          durationSec: schedMedia?.durationSec ?? null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Could not schedule WhatsApp message',
          description: json.message || json.error || 'Ensure phone and future schedule time are valid.',
          variant: 'error',
        })
        return
      }
      setSchedPhone('')
      setSchedBody('')
      setSchedWhen('')
      setSchedMedia(null)
      toast({ title: 'Scheduled WhatsApp Queued', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleSendScheduledWaMe(s: WaScheduledItem) {
    const digits = extractDigits(s.chatId || s.chat_id)
    const waUrl =
      s.wa_me_url ||
      s.waMeUrl ||
      `https://wa.me/${digits}?text=${encodeURIComponent(s.message || '')}`
    setBusy(`sched_send_${s.id}`)
    try {
      const win = window.open(waUrl, '_blank', 'noopener,noreferrer')
      const res = await fetch(`/api/v2/wa/api/scheduled/${encodeURIComponent(s.id)}/mark-sent`, {
        method: 'POST',
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({
          title: 'Could not mark scheduled message sent',
          description: j.message || 'Try again.',
          variant: 'error',
        })
        return
      }
      if (!win) {
        setWaMeFallbackBanner({ url: waUrl, phone: digits, blocked: true })
      }
      toast({
        title: !win ? 'Marked Sent — Popup Blocked (Use Direct Link)' : 'Opened in WhatsApp & Marked Sent!',
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleRetryScheduled(id: string) {
    setBusy(`sched_retry_${id}`)
    try {
      const res = await fetch(`/api/v2/wa/api/scheduled/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Retry failed', description: j.message || 'Could not retry scheduled item.', variant: 'error' })
        return
      }
      toast({ title: 'Scheduled message re-queued', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleDeleteScheduled(id: string) {
    setBusy(`sched_del_${id}`)
    try {
      const res = await fetch(`/api/v2/wa/api/scheduled/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({ title: 'Could not cancel scheduled message', description: j.message || 'Try again.', variant: 'error' })
        return
      }
      toast({ title: 'Scheduled message removed', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleSaveAiConfig() {
    setBusy('ai_save')
    try {
      const res = await fetch('/api/v2/wa/api/ai-agent', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: aiEnabled,
          nickname: aiNickname,
          instructions: aiInstructions,
          archetype: aiArchetype,
          delaySeconds: Math.max(0, Number(aiDelaySeconds) || 0),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Could not save AI settings',
          description: json.message || 'Please check configuration and try again.',
          variant: 'error',
        })
        return
      }
      toast({ title: 'Saved WhatsApp AI Auto-Responder', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleTestAi() {
    if (!testPrompt.trim()) return
    setBusy('ai_test')
    try {
      const res = await fetch('/api/v2/wa/api/ai-agent/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: testPrompt }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'AI test failed', description: json.message || 'Try again.', variant: 'error' })
        return
      }
      if (json.data?.reply) {
        setTestReply(json.data.reply)
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleAddFaq(e: React.FormEvent) {
    e.preventDefault()
    if (!faqQ.trim() || !faqA.trim()) return
    const res = await fetch('/api/v2/wa/v1/knowledge-base/faq/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: faqQ.trim(), answer: faqA.trim() }),
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      toast({ title: 'Could not add FAQ', description: j.message || 'Try again.', variant: 'error' })
      return
    }
    setFaqQ('')
    setFaqA('')
    toast({ title: 'FAQ added to Knowledge Base', variant: 'success' })
    await loadHub()
  }

  async function handleSaveFaqEdit(contextId: string) {
    if (!editFaqQ.trim() || !editFaqA.trim()) return
    setBusy(`faq_edit_${contextId}`)
    try {
      let res = await fetch(`/api/v2/wa/v1/knowledge-base/${encodeURIComponent(contextId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: editFaqQ.trim(), answer: editFaqA.trim() }),
      })
      if (res.status === 404) {
        res = await fetch('/api/v2/wa/v1/knowledge-base/faq/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: editFaqQ.trim(), answer: editFaqA.trim() }),
        })
      }
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        toast({ title: 'Could not update FAQ', description: j.message || 'Try again.', variant: 'error' })
        return
      }
      setEditingFaqId(null)
      toast({ title: 'FAQ updated', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleDeleteFaq(contextId: string) {
    setBusy(`faq_del_${contextId}`)
    try {
      let res = await fetch(`/api/v2/wa/v1/knowledge-base/${encodeURIComponent(contextId)}`, {
        method: 'DELETE',
      })
      if (res.status === 404) {
        res = await fetch(`/api/v2/wa/v1/knowledge-base/faq/${encodeURIComponent(contextId)}`, {
          method: 'DELETE',
        })
      }
      if (!res.ok) {
        toast({ title: 'Could not delete FAQ', variant: 'error' })
        return
      }
      toast({ title: 'FAQ deleted', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleCreateBroadcast(e: React.FormEvent) {
    e.preventDefault()
    if (!bcastTemplate.trim() && !bcastMedia) return
    setBusy('bcast_create')
    try {
      const manualPhones = bcastListId
        ? []
        : bcastManualCsv
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .map((line) => {
              const [phone = '', firstName = '', company = ''] = line.split(',').map((s) => s.trim())
              return { phone, firstName: firstName || undefined, company: company || undefined }
            })

      const res = await fetch('/api/v2/wa/api/broadcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: bcastName,
          leadListId: bcastListId || null,
          manualPhones,
          templateBody: bcastTemplate,
          mediaUrl: bcastMedia?.mediaUrl ?? null,
          mediaType: bcastMedia?.mediaType ?? null,
          mediaFilename: bcastMedia?.mediaFilename ?? null,
          durationSec: bcastMedia?.durationSec ?? null,
          dailyCap: bcastDailyCap,
          minJitterSec: 20,
          maxJitterSec: 45,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast({
          title: 'Broadcast could not start',
          description: json.message || 'Select a Lead List or provide at least one valid phone number.',
          variant: 'error',
        })
        return
      }
      setBcastMedia(null)
      if (!bcastListId) setBcastManualCsv('')
      toast({
        title: 'WhatsApp Broadcast Queued!',
        description: `Staggered ${json.data?.totalRecipients ?? 0} recipients with 20–45s anti-ban jitter (${bcastDailyCap}/day cap).`,
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleBroadcastAction(id: string, action: 'pause' | 'resume' | 'retry_failed') {
    setBusy(`bcast_${action}_${id}`)
    try {
      const res = await fetch(`/api/v2/wa/api/broadcasts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: `Broadcast ${action} failed`,
          description: j.message || 'Could not update broadcast.',
          variant: 'error',
        })
        return
      }
      toast({
        title:
          action === 'pause'
            ? 'Broadcast Paused'
            : action === 'resume'
              ? 'Broadcast Resumed'
              : 'Failed Recipients Re-Queued',
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleDeleteBroadcast(id: string, name: string) {
    const ok = await confirm({
      title: 'Delete broadcast?',
      description: `Remove "${name}" and its queued recipients?`,
      confirmLabel: 'Delete',
      variant: 'danger',
    })
    if (!ok) return
    setBusy(`bcast_del_${id}`)
    try {
      ++loadHubSeqRef.current
      const res = await fetch(`/api/v2/wa/api/broadcasts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        toast({ title: 'Could not delete broadcast', variant: 'error' })
        return
      }
      setBroadcasts((prev) => prev.filter((b) => b.id !== id))
      toast({ title: 'Broadcast deleted', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleLaunchNextBroadcastWaMe(b: WaBroadcastItem) {
    if (!b.nextPending) return
    setBusy(`bcast_next_${b.id}`)
    try {
      const win = window.open(b.nextPending.waMeUrl, '_blank', 'noopener,noreferrer')
      const res = await fetch(
        `/api/v2/wa/api/broadcasts/recipient/${encodeURIComponent(b.nextPending.id)}/mark-sent`,
        { method: 'POST' },
      )
      if (res.ok) {
        if (!win) {
          setWaMeFallbackBanner({
            url: b.nextPending.waMeUrl,
            phone: b.nextPending.phone,
            blocked: true,
          })
        }
        toast({
          title: `Sent to ${b.nextPending.recipientName || `+${b.nextPending.phone}`}!`,
          description: !win
            ? 'Popup blocked — use direct WhatsApp Web link. Logged in Unified Inbox.'
            : 'Logged in Unified Inbox & advanced broadcast queue.',
          variant: 'success',
        })
        await loadHub()
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleAddOptOut(e: React.FormEvent) {
    e.preventDefault()
    if (!optOutPhone.trim()) return
    setBusy('optout_add')
    try {
      const res = await fetch('/api/v2/wa/api/opt-outs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: optOutPhone.trim(),
          reason: optOutReason.trim() || 'Manual opt-out',
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Could not add opt-out number',
          description: j.message || 'Enter a valid 7–15 digit phone number.',
          variant: 'error',
        })
        return
      }
      setOptOutPhone('')
      toast({ title: 'Phone added to STOP suppression list', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleRemoveOptOut(idOrPhone: string) {
    setBusy(`optout_del_${idOrPhone}`)
    try {
      const res = await fetch(`/api/v2/wa/api/opt-outs/${encodeURIComponent(idOrPhone)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        toast({ title: 'Could not remove opt-out entry', variant: 'error' })
        return
      }
      toast({ title: 'Removed from suppression list', variant: 'success' })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleUpdateTicket(id: string, patch: { status?: string; priority?: string }) {
    const res = await fetch(`/api/v2/wa/api/tickets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      toast({ title: 'Ticket update failed', description: j.message || 'Try again.', variant: 'error' })
      return
    }
    toast({ title: 'Ticket updated', variant: 'success' })
    await loadHub()
  }

  async function handleDeleteTicket(id: string) {
    const res = await fetch(`/api/v2/wa/api/tickets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (!res.ok) {
      toast({ title: 'Could not delete ticket', variant: 'error' })
      return
    }
    toast({ title: 'Ticket deleted', variant: 'success' })
    await loadHub()
  }

  async function handleRotateSigningKey() {
    setBusy('rotate_sk')
    try {
      ++loadHubSeqRef.current
      const res = await fetch('/api/v2/wa/api/webhooks/signing-key/regenerate', {
        method: 'POST',
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: 'Could not rotate signing key', description: j.message || 'Try again.', variant: 'error' })
        return
      }
      ++loadHubSeqRef.current
      setSigningKey(j.data?.signing_key ?? null)
      toast({ title: 'Webhook HMAC signing key rotated', variant: 'success' })
    } finally {
      setBusy(null)
    }
  }

  async function handleTestWebhook(id: number) {
    setBusy(`wh_test_${id}`)
    try {
      const res = await fetch(`/api/v2/wa/api/webhooks/${id}/test`, {
        method: 'POST',
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({
          title: 'Webhook test ping failed',
          description: j.message || 'Check endpoint URL and SSRF rules.',
          variant: 'error',
        })
        return
      }
      toast({ title: 'Test webhook ping dispatched!', variant: 'success' })
    } finally {
      setBusy(null)
    }
  }

  async function handleDeleteWebhook(id: number) {
    const res = await fetch(`/api/v2/wa/api/webhooks/${id}`, {
      method: 'DELETE',
    })
    if (!res.ok) {
      toast({ title: 'Could not delete webhook', variant: 'error' })
      return
    }
    toast({ title: 'Webhook removed', variant: 'success' })
    await loadHub()
  }

  return (
    <AppShell>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <MessageCircle className="w-6 h-6 text-[#25D366]" />
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
                WhatsApp Messaging Hub
              </h1>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300">
                Baileys QR + 1-Click Web Ready
              </span>
              <button
                type="button"
                onClick={() => setShowWorkerDrawer((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border cursor-pointer transition ${
                  workerStatus?.online
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-200'
                }`}
              >
                <Server className="w-3 h-3" />
                {workerStatus?.online
                  ? `24/7 Worker Online (${workerStatus.worker?.hostname || 'active'})`
                  : '24/7 Worker Setup'}
              </button>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              Send direct WhatsApp outreach, attach PDFs &amp; voice notes, link QR/Pairing phones, and run AI auto-replies — synced automatically with Unified Inbox.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(analytics?.connected_phones ?? 0) === 0 && (
              <button
                type="button"
                onClick={() => {
                  setTab('phones')
                  const unpaired = phones.find((p) => !p.is_ready)
                  if (unpaired) {
                    livePair.startQrStream(unpaired.phone_id)
                  } else {
                    void handleAddPhone()
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 shadow-xs transition cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                Scan QR to Link WhatsApp
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadHub()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Collapsible 24/7 Unattended Worker Status & Setup Drawer */}
        {showWorkerDrawer && (
          <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span className="text-sm font-bold text-gray-900 dark:text-white">
                  24/7 Unattended Baileys Worker &amp; Neon PostgreSQL Command Bus
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    workerStatus?.online
                      ? 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900/60 dark:text-emerald-200'
                      : 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'
                  }`}
                >
                  {workerStatus?.online ? 'Worker Heartbeat Active' : 'Serverless wa.me Fallback Active'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowWorkerDrawer(false)}
                className="text-xs font-semibold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 cursor-pointer"
              >
                Close
              </button>
            </div>

            {workerStatus?.online && workerStatus.worker ? (
              <p className="text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-emerald-600" />
                Connected to dedicated worker <strong>{workerStatus.worker.workerId}</strong> ({workerStatus.worker.connectedPhones} live socket(s), {workerStatus.worker.processedCommands} commands processed, uptime {workerStatus.worker.uptimeSec}s). Single-leader PostgreSQL lease lock active — zero 440 socket conflicts.
              </p>
            ) : (
              <p className="text-xs text-gray-700 dark:text-gray-300">
                Run the lightweight worker anywhere (Docker, Railway, Render, VPS, or laptop) using the same <code className="font-mono">DATABASE_URL</code> + <code className="font-mono">ENCRYPTION_KEY</code> — zero public ports or Redis required. Once started, Vercel routes sends, QR pairing, PDFs &amp; voice notes hands-free through the shared Neon DB Command Bus.
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {[
                {
                  label: '1-Command Node / Laptop / VPS',
                  cmd: 'cd webapp && npm run worker:whatsapp',
                },
                {
                  label: 'Docker Compose / Cloud Container',
                  cmd: 'docker compose up -d wa-worker',
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase">{item.label}</div>
                    <code className="text-xs font-mono text-gray-900 dark:text-gray-100 truncate block">
                      {item.cmd}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(item.cmd)
                      toast({ title: 'Copied command!', description: item.cmd, variant: 'success' })
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-gray-100 hover:bg-indigo-100 text-gray-700 dark:bg-gray-800 dark:hover:bg-indigo-900/60 dark:text-gray-200 cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 4 Clean KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Connected Phones', value: analytics?.connected_phones ?? 0 },
            { label: 'Active Chats', value: analytics?.total_chats ?? chats.length },
            { label: 'Messages Logged', value: analytics?.total_messages ?? 0 },
            { label: 'Reply Rate', value: `${analytics?.reply_rate_pct ?? 0}%` },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4"
            >
              <div className="text-xs text-gray-500 dark:text-gray-400">{k.label}</div>
              <div className="text-xl font-extrabold text-gray-900 dark:text-white mt-0.5">
                {k.value}
              </div>
            </div>
          ))}
        </div>

        {/* 6 Clean Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-800 pb-3">
          {[
            { id: 'chats' as const, label: 'Chats & Instant Send', icon: Send },
            { id: 'broadcasts' as const, label: 'Bulk Broadcasts & Drip', icon: Megaphone },
            { id: 'phones' as const, label: 'Connected Phones (QR)', icon: QrCode },
            { id: 'scheduled' as const, label: 'Scheduled Queue', icon: CalendarClock },
            { id: 'ai' as const, label: 'AI Auto-Responder & FAQs', icon: Bot },
            { id: 'ops' as const, label: 'Labels, Tickets & Webhooks', icon: Shield },
          ].map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-[#25D366] text-slate-950 shadow-xs'
                    : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            )
          })}
        </div>

        {/* ─────────── TAB 1: CHATS & INSTANT SEND ─────────── */}
        {tab === 'chats' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Chat List + Search + Label Filter + Show Archived */}
            <div className="lg:col-span-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                  WhatsApp Threads ({filteredChats.length})
                </h2>
                <button
                  type="button"
                  onClick={handleStartNewMessage}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-900/60 transition cursor-pointer"
                >
                  + New Message
                </button>
              </div>

              {/* Search, Label Filter & Archived Toggle */}
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={chatSearch}
                    onChange={(e) => setChatSearch(e.target.value)}
                    placeholder="Search name, +phone, or message…"
                    aria-label="Search WhatsApp threads"
                    className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 pl-8 pr-3 py-1.5 text-xs text-gray-900 dark:text-gray-100 placeholder-gray-400"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <select
                    value={chatLabelFilter}
                    onChange={(e) => setChatLabelFilter(e.target.value)}
                    aria-label="Filter threads by label"
                    className="flex-1 min-w-[120px] rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-1 text-[11px] text-gray-700 dark:text-gray-200"
                  >
                    <option value="">All Labels</option>
                    {labels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-gray-600 dark:text-gray-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showArchived}
                      onChange={(e) => setShowArchived(e.target.checked)}
                      className="accent-emerald-600 rounded"
                    />
                    Show Archived
                  </label>
                </div>
              </div>

              <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                {filteredChats.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400 py-8 text-center">
                    {chats.length === 0
                      ? 'No WhatsApp threads yet — send your first message on the right!'
                      : 'No threads match your current search or filter.'}
                  </p>
                ) : (
                  filteredChats.map((c) => {
                    const peerLabel = describeWhatsAppChatId(c.chat_id)
                    const isArchived = Boolean(c.is_archived) || c.status === 'archived'
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedChatId(c.chat_id)
                          setQuickTicketOpen(false)
                        }}
                        className={`w-full text-left rounded-xl p-3 border transition cursor-pointer ${
                          selectedChatId === c.chat_id
                            ? 'border-[#25D366] bg-[#25D366]/10'
                            : 'border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-gray-900 dark:text-white truncate">
                            {c.chat_name}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {c.unread_count > 0 && (
                              <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1.5 rounded-full text-[10px] font-bold bg-[#25D366] text-slate-950">
                                {c.unread_count}
                              </span>
                            )}
                            <span className="text-[10px] text-gray-400 capitalize">
                              {isArchived ? 'archived' : c.status}
                            </span>
                          </div>
                        </div>
                        <div className="text-[11px] font-mono text-gray-500 dark:text-gray-400 truncate">
                          {peerLabel}
                        </div>
                        {c.last_message && (
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                            {c.last_message}
                          </p>
                        )}
                        {Array.isArray(c.labels) && c.labels.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {c.labels.map((l) => (
                              <span
                                key={l.id}
                                style={{ borderColor: l.color || '#25D366', color: l.color || '#25D366' }}
                                className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold border bg-white/80 dark:bg-gray-950/80"
                              >
                                {l.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    )
                  })
                )}
              </div>
            </div>

            {/* Right: Conversation View + Composer */}
            <div className="lg:col-span-8 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 flex flex-col justify-between gap-4 min-h-[460px]">
              <div className="space-y-3">
                <div className="border-b border-gray-100 dark:border-gray-800 pb-3 space-y-2.5">
                  {selectedChatId ? (
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-gray-900 dark:text-white truncate">
                            {activeChat?.chat_name || describeWhatsAppChatId(selectedChatId)}
                          </span>
                          <span className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
                            {describeWhatsAppChatId(selectedChatId)}
                          </span>
                        </div>
                        {activeChat && activeChat.labels?.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {activeChat.labels.map((l) => (
                              <span
                                key={l.id}
                                style={{ borderColor: l.color || '#25D366', color: l.color || '#25D366' }}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border bg-white/80 dark:bg-gray-950/80"
                              >
                                {l.name}
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveChatLabel(selectedChatId, l.id)}
                                  title={`Remove label ${l.name}`}
                                  className="hover:opacity-75 cursor-pointer"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Active Thread Header Actions */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              void handleAssignChatLabel(selectedChatId, e.target.value)
                            }
                          }}
                          aria-label="Assign label to chat"
                          className="rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-gray-200 cursor-pointer"
                        >
                          <option value="">+ Assign Label</option>
                          {labels.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => {
                            const nextOpen = !quickTicketOpen
                            setQuickTicketOpen(nextOpen)
                            if (nextOpen && !quickTicketSubject.trim()) {
                              setQuickTicketSubject(
                                `Follow-up: ${activeChat?.chat_name || `+${extractDigits(selectedChatId)}`}`,
                              )
                            }
                            setNewTicketChatId(selectedChatId)
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 cursor-pointer"
                        >
                          <Ticket className="w-3 h-3" />
                          Create Ticket
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const targetChat: WaChatSummary = activeChat ?? {
                              id: selectedChatId,
                              chat_id: selectedChatId,
                              org_phone: 'default',
                              chat_name: selectedChatId.replace(/@.+$/, ''),
                              chat_type: 'user',
                              status: 'open',
                              is_archived: false,
                              assigned_to: null,
                              unread_count: 0,
                              flag_count: 0,
                              labels: [],
                              last_message: null,
                              last_message_at: new Date().toISOString(),
                            }
                            void handleToggleArchiveChat(targetChat)
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer"
                        >
                          {Boolean(activeChat?.is_archived) || activeChat?.status === 'archived' ? (
                            <>
                              <ArchiveRestore className="w-3 h-3" />
                              Unarchive
                            </>
                          ) : (
                            <>
                              <Archive className="w-3 h-3" />
                              Archive
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDeleteChat(selectedChatId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Recipient WhatsApp Number (with country code, e.g. 919876543210 or 14155552671)
                      </label>
                      <input
                        ref={toPhoneInputRef}
                        type="tel"
                        value={toPhoneInput}
                        onChange={(e) => setToPhoneInput(e.target.value)}
                        placeholder="919876543210"
                        className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                      />
                    </div>
                  )}

                  {/* Quick Create Ticket Bar (pre-filling chat_id) */}
                  {selectedChatId && quickTicketOpen && (
                    <form
                      onSubmit={handleQuickCreateTicket}
                      className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 p-2.5 flex flex-wrap items-center gap-2"
                    >
                      <span className="text-[11px] font-mono text-indigo-700 dark:text-indigo-300">
                        Chat: +{extractDigits(selectedChatId)}
                      </span>
                      <input
                        type="text"
                        required
                        value={quickTicketSubject}
                        onChange={(e) => setQuickTicketSubject(e.target.value)}
                        placeholder="Ticket subject…"
                        className="flex-1 min-w-[160px] rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-gray-900 px-2.5 py-1 text-xs text-gray-900 dark:text-gray-100"
                      />
                      <select
                        value={quickTicketPriority}
                        onChange={(e) => setQuickTicketPriority(e.target.value)}
                        className="rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-gray-900 px-2 py-1 text-xs text-gray-900 dark:text-gray-100"
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busy === 'quick_ticket'}
                        className="px-3 py-1 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                      >
                        {busy === 'quick_ticket' ? 'Creating…' : 'Save Ticket'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickTicketOpen(false)}
                        className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </form>
                  )}
                </div>

                <div className="space-y-2 max-h-[290px] overflow-y-auto pr-1">
                  {selectedChatId && messagesLoading && messages.length === 0 && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 py-8 text-center flex items-center justify-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#25D366]" />
                      Loading messages…
                    </p>
                  )}
                  {selectedChatId && !messagesLoading && messages.length === 0 && (
                    <p className="text-xs text-gray-400 py-8 text-center">
                      No messages in this thread yet.
                    </p>
                  )}
                  {messages.map((m) => (
                    <div
                      key={m.unique_id}
                      className={`flex ${m.from_me ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-xs space-y-1.5 ${
                          m.from_me
                            ? 'bg-[#dcf8c6] dark:bg-emerald-900/60 text-slate-900 dark:text-slate-100'
                            : 'bg-gray-100 dark:bg-gray-800 text-gray-900 dark:text-gray-100'
                        }`}
                      >
                        {m.media_path && (
                          <div className="pb-1">
                            {m.message_type === 'image' ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={m.media_path}
                                alt="WhatsApp attachment"
                                className="max-h-44 rounded-lg border border-black/10"
                              />
                            ) : m.message_type === 'ptt' || m.message_type === 'audio' ? (
                              <audio src={m.media_path} controls className="h-8 max-w-[230px]" />
                            ) : (
                              <a
                                href={m.media_path}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-gray-900/80 border border-black/10 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 hover:underline"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                Open Attachment
                              </a>
                            )}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                        <div className="flex items-center justify-end gap-2 text-[10px] opacity-70">
                          {typeof m.duration === 'number' && m.duration > 0 && (
                            <span>{m.duration}s</span>
                          )}
                          <span>{new Date(m.timestamp).toLocaleTimeString()}</span>
                          <button
                            type="button"
                            onClick={() => void handleFlagMessage(m.unique_id)}
                            title="Flag message for follow-up"
                            className="hover:opacity-100 cursor-pointer"
                          >
                            <Flag className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-gray-100 dark:border-gray-800 space-y-2">
                {waMeFallbackBanner && (
                  <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-emerald-900 dark:text-emerald-200">
                      {waMeFallbackBanner.blocked
                        ? `Popup blocked for +${waMeFallbackBanner.phone} — launch manually:`
                        : `Ready in WhatsApp for +${waMeFallbackBanner.phone}:`}{' '}
                      <a
                        href={waMeFallbackBanner.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 underline hover:no-underline ml-1"
                      >
                        Open in WhatsApp Web →
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => setWaMeFallbackBanner(null)}
                      className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white font-semibold cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-gray-400 font-medium">Quick /slash templates:</span>
                  {STARTER_QUICK_REPLIES.map((q) => (
                    <button
                      key={q.slash}
                      type="button"
                      onClick={() => setComposeText(interpolateChatTemplate(q.body))}
                      className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-gray-100 dark:bg-gray-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-gray-700 dark:text-gray-200 hover:text-emerald-800 dark:hover:text-emerald-300 border border-gray-200 dark:border-gray-700 cursor-pointer"
                    >
                      {q.slash}
                    </button>
                  ))}
                </div>
                <WhatsAppMediaBar value={chatMedia} onChange={setChatMedia} />
                <form onSubmit={handleSmartSend} className="relative flex items-end gap-2">
                  {chatSnippetPicker.popover}
                  <textarea
                    ref={chatComposeRef}
                    rows={2}
                    value={composeText}
                    onChange={(e) => setComposeText(e.target.value)}
                    onKeyDown={chatSnippetPicker.handleKeyDown}
                    placeholder="Write a WhatsApp message… (type / for saved snippets, or click a quick template above)"
                    className="flex-1 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3.5 py-2.5 text-xs text-gray-900 dark:text-gray-100"
                  />
                  <button
                    type="submit"
                    disabled={busy === 'send'}
                    className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 transition cursor-pointer shrink-0"
                  >
                    {busy === 'send' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    Send WhatsApp
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* ─────────── TAB 2: BULK BROADCASTS & ANTI-BAN DRIP ─────────── */}
        {tab === 'broadcasts' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form
                onSubmit={handleCreateBroadcast}
                className="lg:col-span-5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3.5"
              >
                <div>
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-[#25D366]" />
                    Launch Anti-Ban WhatsApp Broadcast
                  </h2>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Staggers messages with 20–45s human jitter, enforces per-phone daily caps, and auto-suppresses <code className="font-mono">STOP</code> replies.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Campaign Name
                  </label>
                  <input
                    type="text"
                    required
                    value={bcastName}
                    onChange={(e) => setBcastName(e.target.value)}
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      Recipient Source
                    </label>
                    <select
                      value={bcastListId}
                      onChange={(e) => setBcastListId(e.target.value)}
                      className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-2 text-xs text-gray-900 dark:text-gray-100"
                    >
                      <option value="">Manual CSV list below</option>
                      {leadLists.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.leadCount})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      Daily Cap (Anti-Ban)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={bcastDailyCap}
                      onChange={(e) => setBcastDailyCap(Number(e.target.value || 50))}
                      className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                    />
                  </div>
                </div>

                {bcastListId ? (
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200">
                    Importing contacts exclusively from selected Lead List (manual CSV disabled so extra numbers are never mixed in).
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      Recipients (<code className="font-mono">phone, firstName, company</code> — one per line)
                    </label>
                    <textarea
                      rows={3}
                      value={bcastManualCsv}
                      onChange={(e) => setBcastManualCsv(e.target.value)}
                      placeholder={'919876543210, Elena, NordPay EU\n6591234567, Marcus, CloudLedger SG'}
                      className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs font-mono text-gray-900 dark:text-gray-100 placeholder-gray-400"
                    />
                  </div>
                )}

                <div className="relative space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                      Message Template (<code className="font-mono">{'{{firstName}}'}</code>, <code className="font-mono">{'{{company}}'}</code>)
                    </label>
                    <div className="flex gap-1">
                      {STARTER_QUICK_REPLIES.map((q) => (
                        <button
                          key={q.slash}
                          type="button"
                          onClick={() => setBcastTemplate(q.body)}
                          className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-100 dark:bg-gray-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-gray-700 dark:text-gray-200 hover:text-emerald-800 dark:hover:text-emerald-300 border border-gray-200 dark:border-gray-700 cursor-pointer"
                        >
                          {q.slash}
                        </button>
                      ))}
                    </div>
                  </div>
                  {bcastSnippetPicker.popover}
                  <textarea
                    ref={bcastComposeRef}
                    rows={3}
                    value={bcastTemplate}
                    onChange={(e) => setBcastTemplate(e.target.value)}
                    onKeyDown={bcastSnippetPicker.handleKeyDown}
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Shared Pitch Deck / Image / Voice Note (optional)
                  </label>
                  <WhatsAppMediaBar value={bcastMedia} onChange={setBcastMedia} compact />
                </div>

                <button
                  type="submit"
                  disabled={busy === 'bcast_create'}
                  className="w-full py-2.5 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer"
                >
                  {busy === 'bcast_create' ? 'Queueing Broadcast…' : 'Queue Anti-Ban Broadcast'}
                </button>
              </form>

              <div className="lg:col-span-7 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                    Active &amp; Completed Broadcasts ({broadcasts.length})
                  </h2>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">
                    Auto-drips via QR socket · 1-Click Sequential Queue on Web
                  </span>
                </div>

                {broadcasts.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400 py-10 text-center">
                    No broadcasts yet — launch your first anti-ban campaign on the left!
                  </p>
                ) : (
                  <div className="space-y-3">
                    {broadcasts.map((b) => (
                      <div
                        key={b.id}
                        className="rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold text-gray-900 dark:text-white">
                              {b.name}
                            </div>
                            <div className="text-[11px] text-gray-500 dark:text-gray-400">
                              Sent {b.sentCount} / {b.totalRecipients}
                              {b.failedCount ? ` · Failed ${b.failedCount}` : ''}
                              {b.skippedCount ? ` · Suppressed ${b.skippedCount}` : ''} · Cap {b.dailyCap}/day · {b.minJitterSec}–{b.maxJitterSec}s jitter
                              {b.mediaFilename ? ` · 📎 ${b.mediaFilename}` : ''}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                b.status === 'completed'
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : b.status === 'paused'
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                    : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                              }`}
                            >
                              {b.status}
                            </span>

                            {b.status !== 'completed' && (
                              <button
                                type="button"
                                disabled={busy === `bcast_${b.status === 'paused' ? 'resume' : 'pause'}_${b.id}`}
                                onClick={() =>
                                  void handleBroadcastAction(
                                    b.id,
                                    b.status === 'paused' ? 'resume' : 'pause',
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer"
                              >
                                {b.status === 'paused' ? (
                                  <>
                                    <Play className="w-3 h-3" />
                                    Resume
                                  </>
                                ) : (
                                  <>
                                    <Pause className="w-3 h-3" />
                                    Pause
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={busy === `bcast_retry_failed_${b.id}`}
                              onClick={() => void handleBroadcastAction(b.id, 'retry_failed')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retry Failed
                            </button>

                            <button
                              type="button"
                              disabled={busy === `bcast_del_${b.id}`}
                              onClick={() => void handleDeleteBroadcast(b.id, b.name)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete
                            </button>
                          </div>
                        </div>

                        {b.nextPending && (
                          <div className="rounded-lg bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 p-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-gray-900 dark:text-white truncate">
                                Next up: {b.nextPending.recipientName || `+${b.nextPending.phone}`}
                                {b.nextPending.company ? ` · ${b.nextPending.company}` : ''}
                              </div>
                              <p className="text-[11px] text-gray-600 dark:text-gray-300 truncate mt-0.5">
                                {b.nextPending.renderedMessage}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busy === `bcast_next_${b.id}`}
                              onClick={() => void handleLaunchNextBroadcastWaMe(b)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer shrink-0"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Send Next in WhatsApp Web →
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* STOP Opt-Out Suppression List */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Ban className="w-4 h-4 text-rose-500" />
                    STOP Opt-Out Suppression List ({optOuts.length})
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Contacts who reply <code className="font-mono">STOP</code> or are added below are automatically suppressed from all broadcasts and drips.
                  </p>
                </div>
              </div>

              <form onSubmit={handleAddOptOut} className="flex flex-wrap items-center gap-2">
                <input
                  type="tel"
                  required
                  value={optOutPhone}
                  onChange={(e) => setOptOutPhone(e.target.value)}
                  placeholder="Phone with country code (e.g. 919876543210)"
                  className="flex-1 min-w-[200px] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                />
                <input
                  type="text"
                  value={optOutReason}
                  onChange={(e) => setOptOutReason(e.target.value)}
                  placeholder="Reason (e.g. STOP / Do Not Contact)"
                  className="flex-1 min-w-[180px] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                />
                <button
                  type="submit"
                  disabled={busy === 'optout_add'}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                >
                  {busy === 'optout_add' ? 'Adding…' : '+ Suppress Number'}
                </button>
              </form>

              {optOuts.length === 0 ? (
                <p className="text-xs text-gray-400 py-2">No opted-out numbers recorded.</p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {optOuts.map((o) => (
                    <div
                      key={o.id || o.phone}
                      className="inline-flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-1.5 text-xs"
                    >
                      <span className="font-mono font-semibold text-rose-900 dark:text-rose-200">
                        +{extractDigits(o.phone) || o.phone}
                      </span>
                      {o.reason && (
                        <span className="text-[11px] text-rose-700 dark:text-rose-300">
                          · {o.reason}
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={busy === `optout_del_${o.id || o.phone}`}
                        onClick={() => void handleRemoveOptOut(o.id || o.phone)}
                        title="Remove from opt-out suppression list"
                        className="text-rose-600 dark:text-rose-300 hover:text-rose-900 dark:hover:text-white font-bold cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─────────── TAB 3: CONNECTED PHONES (QR & PAIRING CODE) ─────────── */}
        {tab === 'phones' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-2xl">
                <div className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Phone className="w-4 h-4 text-[#128C7E]" />
                  Multi-Device WhatsApp Sessions (Baileys + PostgreSQL Auth State)
                </div>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  Scan a live QR code or enter an 8-character phone pairing code to link your WhatsApp directly (persisted in encrypted PostgreSQL auth state), or send anytime via 1-Click WhatsApp Web (<code className="font-mono">wa.me</code>).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={newPhoneLabel}
                  onChange={(e) => setNewPhoneLabel(e.target.value)}
                  placeholder="Phone label (e.g. Sales Primary)"
                  aria-label="Optional WhatsApp phone label"
                  className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100 placeholder-gray-400"
                />
                <button
                  type="button"
                  disabled={busy === 'add_phone'}
                  onClick={() => void handleAddPhone()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer shrink-0"
                >
                  {busy === 'add_phone' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  Add WhatsApp Phone
                </button>
              </div>
            </div>

            {phones.length === 0 ? (
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-8 text-center text-xs text-gray-500 dark:text-gray-400">
                No phone sessions added yet — enter an optional label and click <strong>Add WhatsApp Phone</strong> above to generate a QR code or pairing code.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {phones.map((p) => {
                  const isLiveThisPhone = livePair.activePhoneId === p.phone_id
                  const displayQr =
                    (isLiveThisPhone && livePair.qrDataUrl) || qrByPhone[p.phone_id] || null
                  return (
                  <div
                    key={p.phone_id}
                    className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-gray-900 dark:text-white truncate">
                            {p.org_phone ? `+${p.org_phone}` : `Session ${p.phone_id.slice(0, 8)}`}
                          </span>
                          {(p.phone_label || p.display_name) && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              {p.phone_label || p.display_name}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-gray-400 truncate">{p.phone_id}</div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                          p.is_ready
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        }`}
                      >
                        {p.is_ready ? 'CONNECTED' : p.wa_state}
                      </span>
                    </div>

                    {isLiveThisPhone &&
                      livePair.stage === 'completing_handshake' &&
                      !p.is_ready && (
                        <div className="flex flex-col items-center gap-2 p-5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-center">
                          <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
                          <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                            QR Scanned! Completing encrypted WhatsApp handshake…
                          </div>
                          <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            Keep this tab open for ~2 seconds while Signal keys sync.
                          </p>
                        </div>
                      )}

                    {isLiveThisPhone &&
                      livePair.stage === 'initializing' &&
                      !displayQr &&
                      pairingPhoneId !== p.phone_id &&
                      !p.is_ready && (
                        <div className="flex flex-col items-center justify-center gap-2 p-6 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800">
                          <Loader2 className="w-6 h-6 animate-spin text-[#25D366]" />
                          <span className="text-xs text-gray-600 dark:text-gray-300">
                            {livePair.statusMessage || 'Generating live WhatsApp QR code…'}
                          </span>
                        </div>
                      )}

                    {displayQr &&
                      !p.is_ready &&
                      !(isLiveThisPhone && livePair.stage === 'completing_handshake') && (
                      <div className="flex flex-col items-center p-3.5 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800">
                        <div className="bg-white p-2.5 rounded-xl border border-gray-200 shadow-xs">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={displayQr}
                            alt="WhatsApp QR Code"
                            className="w-56 h-56 rounded-lg block"
                          />
                        </div>
                        {isLiveThisPhone && livePair.stage === 'qr_ready' ? (
                          <div className="mt-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                            Live Socket Active · Auto-refreshes in {livePair.expiresIn}s
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleFetchQr(p.phone_id)}
                            className="mt-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            Click to activate live scan socket →
                          </button>
                        )}
                        <span className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 text-center">
                          Open WhatsApp → Linked Devices → Link a Device
                        </span>
                      </div>
                    )}

                    {pairingPhoneId === p.phone_id && !p.is_ready && (
                      <div className="rounded-xl bg-gray-50 dark:bg-gray-950 p-3 space-y-2 border border-gray-200 dark:border-gray-800">
                        <div className="flex gap-2">
                          <input
                            type="tel"
                            value={pairingNumber}
                            onChange={(e) => {
                              setPairingNumber(e.target.value)
                              if (pairingError) setPairingError(null)
                            }}
                            placeholder="Phone with country code (e.g. 919876543210)"
                            className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                          />
                          <button
                            type="button"
                            disabled={isLiveThisPhone && livePair.stage === 'initializing'}
                            onClick={() => void handleRequestPairing(p.phone_id)}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shrink-0 disabled:opacity-60"
                          >
                            {isLiveThisPhone && livePair.stage === 'initializing'
                              ? 'Requesting…'
                              : 'Get Code'}
                          </button>
                        </div>
                        {(pairingError || (isLiveThisPhone && livePair.stage === 'error' && livePair.statusMessage)) && (
                          <div role="alert" className="rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-300 leading-snug">
                            {pairingError || livePair.statusMessage}
                          </div>
                        )}
                        {(pairingCode || p.pairing_code) && (
                          <div className="space-y-1 text-center py-1">
                            <div className="font-mono text-lg font-extrabold tracking-widest text-indigo-600 dark:text-indigo-400">
                              {pairingCode || p.pairing_code}
                            </div>
                            <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                              🟢 Live Socket Active — Enter code in WhatsApp → Linked Devices → Link with phone number
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!p.is_ready && (
                        <>
                          <button
                            type="button"
                            disabled={busy === `qr_${p.phone_id}`}
                            onClick={() => void handleFetchQr(p.phone_id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Show QR
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPairingPhoneId(p.phone_id)
                              setPairingCode(null)
                              setPairingError(null)
                            }}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                          >
                            Use Pairing Code
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePhoneAction('restart', p.phone_id)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer"
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePhoneAction('delete', p.phone_id)}
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ─────────── TAB 4: SCHEDULED MESSAGES ─────────── */}
        {tab === 'scheduled' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form
              onSubmit={handleCreateScheduled}
              className="lg:col-span-5 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3"
            >
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                Schedule a Future WhatsApp Message
              </h2>
              <input
                type="tel"
                required
                value={schedPhone}
                onChange={(e) => setSchedPhone(e.target.value)}
                placeholder="Recipient phone (e.g. 919876543210)"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
              />
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-gray-600 dark:text-gray-300">
                    Send Date &amp; Time
                  </label>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700">
                    {localTimezone}
                  </span>
                </div>
                <input
                  type="datetime-local"
                  required
                  min={schedMinLocal}
                  value={schedWhen}
                  onChange={(e) => setSchedWhen(e.target.value)}
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                />
              </div>
              <textarea
                rows={4}
                value={schedBody}
                onChange={(e) => setSchedBody(e.target.value)}
                placeholder="Message text…"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
              />
              <WhatsAppMediaBar value={schedMedia} onChange={setSchedMedia} compact />
              <button
                type="submit"
                disabled={busy === 'sched'}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer"
              >
                {busy === 'sched' ? 'Scheduling…' : 'Schedule WhatsApp Message'}
              </button>
            </form>

            <div className="lg:col-span-7 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                Scheduled Queue ({scheduled.length})
              </h2>
              {scheduled.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400 py-8 text-center">No scheduled messages.</p>
              ) : (
                <div className="space-y-2.5">
                  {scheduled.map((s) => {
                    const targetChat = s.chatId || s.chat_id || ''
                    const digits = extractDigits(targetChat)
                    const schedTime = s.scheduledAt || s.scheduled_at || ''
                    const badgeLabel =
                      s.status === 'awaiting_phone'
                        ? 'Ready to Send (wa.me)'
                        : s.status === 'sent'
                          ? 'Sent'
                          : s.status === 'failed'
                            ? 'Failed'
                            : 'Pending'
                    const badgeClass =
                      s.status === 'sent'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : s.status === 'failed'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                          : s.status === 'awaiting_phone'
                            ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'

                    return (
                      <div
                        key={s.id}
                        className="rounded-xl border border-gray-100 dark:border-gray-800 p-3.5 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-gray-900 dark:text-white truncate">
                              To: +{digits || targetChat.replace(/@.+$/, '')} ·{' '}
                              <span className="font-normal text-gray-500 dark:text-gray-400">
                                {schedTime ? new Date(schedTime).toLocaleString() : ''}
                              </span>
                            </div>
                            <p className="text-gray-600 dark:text-gray-300 mt-0.5 break-words">{s.message}</p>
                            {s.error && (
                              <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                                Error: {s.error}
                              </p>
                            )}
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${badgeClass}`}>
                            {badgeLabel}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {s.status !== 'sent' && (
                            <button
                              type="button"
                              disabled={busy === `sched_send_${s.id}`}
                              onClick={() => void handleSendScheduledWaMe(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Send in WhatsApp →
                            </button>
                          )}
                          {(s.status === 'failed' || s.status === 'awaiting_phone') && (
                            <button
                              type="button"
                              disabled={busy === `sched_retry_${s.id}`}
                              onClick={() => void handleRetryScheduled(s.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy === `sched_del_${s.id}`}
                            onClick={() => void handleDeleteScheduled(s.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer ml-auto"
                          >
                            <Trash2 className="w-3 h-3" />
                            {s.status === 'pending' ? 'Cancel' : 'Delete'}
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─────────── TAB 5: AI AUTO-RESPONDER & FAQ KNOWLEDGE BASE ─────────── */}
        {tab === 'ai' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-500" />
                  WhatsApp AI Auto-Responder
                </h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiEnabled}
                    onChange={(e) => setAiEnabled(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  Enabled
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Assistant Name
                  </label>
                  <input
                    type="text"
                    value={aiNickname}
                    onChange={(e) => setAiNickname(e.target.value)}
                    placeholder="Assistant display name"
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Tone (Archetype)
                  </label>
                  <select
                    value={aiArchetype}
                    onChange={(e) => setAiArchetype(e.target.value)}
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-2 text-xs text-gray-900 dark:text-gray-100"
                  >
                    <option value="professional">Professional</option>
                    <option value="friendly">Friendly</option>
                    <option value="concise">Concise</option>
                    <option value="consultative">Consultative</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Reply Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={aiDelaySeconds}
                    onChange={(e) => setAiDelaySeconds(Math.max(0, Number(e.target.value || 0)))}
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                  />
                </div>
              </div>

              <textarea
                rows={4}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="Instructions (e.g. Qualify inbound leads, share booking link, keep replies under 60 words)…"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
              />
              <button
                type="button"
                disabled={busy === 'ai_save'}
                onClick={() => void handleSaveAiConfig()}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                {busy === 'ai_save' ? 'Saving…' : 'Save AI Responder Settings'}
              </button>

              <div className="pt-3 border-t border-gray-100 dark:border-gray-800 space-y-2">
                <div className="text-xs font-bold text-gray-900 dark:text-white">Test AI Reply Live</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testPrompt}
                    onChange={(e) => setTestPrompt(e.target.value)}
                    className="flex-1 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                  />
                  <button
                    type="button"
                    disabled={busy === 'ai_test'}
                    onClick={() => void handleTestAi()}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900 cursor-pointer"
                  >
                    {busy === 'ai_test' ? 'Testing…' : 'Test'}
                  </button>
                </div>
                {testReply && (
                  <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-900 dark:text-emerald-200">
                    {testReply}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-6 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                FAQ Knowledge Base ({faqs.length})
              </h2>
              <form onSubmit={handleAddFaq} className="space-y-2">
                <input
                  type="text"
                  value={faqQ}
                  onChange={(e) => setFaqQ(e.target.value)}
                  placeholder="Question (e.g. Do you support custom CRM integrations?)"
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                />
                <textarea
                  rows={2}
                  value={faqA}
                  onChange={(e) => setFaqA(e.target.value)}
                  placeholder="Approved answer…"
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs text-gray-900 dark:text-gray-100"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer"
                >
                  + Add FAQ
                </button>
              </form>

              <div className="space-y-2 max-h-72 overflow-y-auto">
                {faqs.map((f) => {
                  const isEditing = editingFaqId === f.contextId
                  return (
                    <div
                      key={f.contextId}
                      className="rounded-xl border border-gray-100 dark:border-gray-800 p-3 text-xs space-y-2"
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editFaqQ}
                            onChange={(e) => setEditFaqQ(e.target.value)}
                            className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                          />
                          <textarea
                            rows={2}
                            value={editFaqA}
                            onChange={(e) => setEditFaqA(e.target.value)}
                            className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy === `faq_edit_${f.contextId}`}
                              onClick={() => void handleSaveFaqEdit(f.contextId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 text-white cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingFaqId(null)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="font-bold text-gray-900 dark:text-white break-words">
                              Q: {f.question}
                            </div>
                            <div className="text-gray-600 dark:text-gray-400 break-words">
                              A: {f.answer}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFaqId(f.contextId)
                                setEditFaqQ(f.question)
                                setEditFaqA(f.answer)
                              }}
                              title="Edit FAQ"
                              className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy === `faq_del_${f.contextId}`}
                              onClick={() => void handleDeleteFaq(f.contextId)}
                              title="Delete FAQ"
                              className="p-1.5 rounded-lg text-gray-500 dark:text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* ─────────── TAB 6: LABELS, TICKETS & WEBHOOKS ─────────── */}
        {tab === 'ops' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Labels */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-[#25D366]" /> Chat Labels ({labels.length})
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={newLabelColor}
                  onChange={(e) => setNewLabelColor(e.target.value)}
                  aria-label="Label color"
                  className="w-8 h-8 rounded-lg border border-gray-300 dark:border-gray-700 bg-transparent p-0.5 cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="VIP, Hot Lead…"
                  className="flex-1 min-w-0 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newLabelName.trim()) return
                    const res = await fetch('/api/v2/wa/api/labels', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: newLabelName.trim(), color: newLabelColor }),
                    })
                    if (!res.ok) {
                      const j = await res.json().catch(() => ({}))
                      toast({ title: 'Could not add label', description: j.message || 'Try again.', variant: 'error' })
                      return
                    }
                    setNewLabelName('')
                    await loadHub()
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {labels.map((l) => (
                  <span
                    key={l.id}
                    style={{ borderColor: l.color || '#25D366', color: l.color || '#25D366' }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border bg-white dark:bg-gray-950"
                  >
                    <span
                      style={{ backgroundColor: l.color || '#25D366' }}
                      className="w-2 h-2 rounded-full shrink-0"
                    />
                    {l.name}
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch(`/api/v2/wa/api/labels/${encodeURIComponent(l.id)}`, {
                          method: 'DELETE',
                        })
                        if (res.ok) {
                          toast({ title: 'Label deleted', variant: 'success' })
                          await loadHub()
                        } else {
                          toast({ title: 'Could not delete label', variant: 'error' })
                        }
                      }}
                      title={`Delete label ${l.name}`}
                      className="hover:opacity-75 font-bold cursor-pointer ml-0.5"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {/* Support / Sales Escalation Tickets */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                <Ticket className="w-4 h-4 text-indigo-500" /> WhatsApp Tickets ({tickets.length})
              </div>
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTicketSubject}
                    onChange={(e) => setNewTicketSubject(e.target.value)}
                    placeholder="Ticket subject…"
                    className="flex-1 min-w-0 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                  />
                  <select
                    value={newTicketPriority}
                    onChange={(e) => setNewTicketPriority(e.target.value)}
                    aria-label="New ticket priority"
                    className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newTicketSubject.trim()) return
                      const res = await fetch('/api/v2/wa/api/tickets', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          subject: newTicketSubject.trim(),
                          priority: newTicketPriority,
                          chat_id: newTicketChatId.trim() || undefined,
                        }),
                      })
                      if (!res.ok) {
                        toast({ title: 'Could not create ticket', variant: 'error' })
                        return
                      }
                      setNewTicketSubject('')
                      setNewTicketChatId('')
                      toast({ title: 'Ticket created', variant: 'success' })
                      await loadHub()
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer shrink-0"
                  >
                    Create
                  </button>
                </div>
                {newTicketChatId && (
                  <div className="flex items-center justify-between text-[11px] text-indigo-700 dark:text-indigo-300 font-mono bg-indigo-50 dark:bg-indigo-950/40 px-2 py-1 rounded">
                    <span>Linked chat: +{extractDigits(newTicketChatId) || newTicketChatId}</span>
                    <button type="button" onClick={() => setNewTicketChatId('')} className="cursor-pointer">×</button>
                  </div>
                )}
              </div>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {tickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-lg border border-gray-100 dark:border-gray-800 p-2.5 text-xs space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-gray-900 dark:text-white truncate">
                          {t.subject}
                        </div>
                        {t.chatId && (
                          <div className="text-[10px] font-mono text-gray-500 dark:text-gray-400">
                            +{extractDigits(t.chatId) || t.chatId}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteTicket(t.id)}
                        title="Delete ticket"
                        className="text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        value={t.status}
                        onChange={(e) => void handleUpdateTicket(t.id, { status: e.target.value })}
                        aria-label={`Status for ticket ${t.subject}`}
                        className="rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 px-1.5 py-0.5 text-[11px] font-semibold text-gray-700 dark:text-gray-200 cursor-pointer"
                      >
                        <option value="open">Open</option>
                        <option value="in_progress">In Progress</option>
                        <option value="resolved">Resolved</option>
                        <option value="closed">Closed</option>
                      </select>
                      <select
                        value={t.priority || 'medium'}
                        onChange={(e) => void handleUpdateTicket(t.id, { priority: e.target.value })}
                        aria-label={`Priority for ticket ${t.subject}`}
                        className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold cursor-pointer ${
                          t.priority === 'urgent' || t.priority === 'high'
                            ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                            : 'border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                        }`}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Outbound Webhooks */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                <Webhook className="w-4 h-4 text-amber-500" /> Signed Webhooks ({webhooks.length})
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  placeholder="https://example.com/wa-hook"
                  className="flex-1 min-w-0 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs text-gray-900 dark:text-gray-100"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newWebhookUrl.trim()) return
                    const res = await fetch('/api/v2/wa/api/webhooks', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ url: newWebhookUrl.trim() }),
                    })
                    const j = await res.json().catch(() => ({}))
                    if (!res.ok || j.success === false) {
                      toast({
                        title: 'Webhook rejected',
                        description: j.message || j.error || 'Provide a valid public HTTPS webhook URL.',
                        variant: 'error',
                      })
                      return
                    }
                    setNewWebhookUrl('')
                    toast({ title: 'Signed webhook added', variant: 'success' })
                    await loadHub()
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white cursor-pointer shrink-0"
                >
                  Add
                </button>
              </div>
              {signingKey && (
                <div className="rounded-lg bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800 p-2 space-y-1.5">
                  <div className="text-[10px] font-mono text-gray-600 dark:text-gray-300 break-all">
                    HMAC Key: {signingKey}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(signingKey)
                        toast({ title: 'Copied HMAC signing key!', variant: 'success' })
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-gray-200/80 dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-300 dark:hover:bg-gray-700 cursor-pointer"
                    >
                      <Copy className="w-2.5 h-2.5" />
                      Copy Key
                    </button>
                    <button
                      type="button"
                      disabled={busy === 'rotate_sk'}
                      onClick={() => void handleRotateSigningKey()}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60 cursor-pointer"
                    >
                      <RefreshCw className={`w-2.5 h-2.5 ${busy === 'rotate_sk' ? 'animate-spin' : ''}`} />
                      Rotate Signing Key
                    </button>
                  </div>
                </div>
              )}
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {webhooks.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg border border-gray-100 dark:border-gray-800 px-2.5 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-mono text-[11px] text-gray-800 dark:text-gray-200">
                      {w.url}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busy === `wh_test_${w.id}`}
                        onClick={() => void handleTestWebhook(w.id)}
                        className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 cursor-pointer"
                      >
                        {busy === `wh_test_${w.id}` ? 'Pinging…' : 'Test Ping'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteWebhook(w.id)}
                        title="Delete webhook"
                        className="text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  )
}
