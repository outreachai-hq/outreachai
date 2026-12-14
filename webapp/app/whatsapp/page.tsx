'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Flag,
  Loader2,
  Megaphone,
  MessageCircle,
  Phone,
  Plus,
  QrCode,
  RefreshCw,
  Send,
  Server,
  Shield,
  Sparkles,
  Tag,
  Ticket,
  Trash2,
  Webhook,
} from 'lucide-react'
import AppShell from '@/components/AppShell'
import { useSnippetPicker } from '@/components/SnippetPicker'
import { useToast } from '@/components/ToastProvider'
import WhatsAppMediaBar, { type WaAttachedMedia } from '@/components/WhatsAppMediaBar'

interface WaPhone {
  phone_id: string
  org_phone: string | null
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
  orgPhone: string
  message: string
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  scheduledAt: string
  status: string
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

type HubTab = 'chats' | 'broadcasts' | 'phones' | 'scheduled' | 'ai' | 'ops'

export default function WhatsAppHubPage() {
  const { toast } = useToast()
  const [tab, setTab] = useState<HubTab>('chats')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)

  const [analytics, setAnalytics] = useState<WaAnalytics | null>(null)
  const [workerStatus, setWorkerStatus] = useState<WaWorkerStatus | null>(null)
  const [showWorkerDrawer, setShowWorkerDrawer] = useState(false)
  const [phones, setPhones] = useState<WaPhone[]>([])
  const [qrByPhone, setQrByPhone] = useState<Record<string, string>>({})
  const [pairingPhoneId, setPairingPhoneId] = useState<string | null>(null)
  const [pairingNumber, setPairingNumber] = useState('')
  const [pairingCode, setPairingCode] = useState<string | null>(null)

  // Chats & Quick Send
  const [chats, setChats] = useState<WaChatSummary[]>([])
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WaMessageItem[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [toPhoneInput, setToPhoneInput] = useState('')
  const [composeText, setComposeText] = useState('')
  const [chatMedia, setChatMedia] = useState<WaAttachedMedia | null>(null)

  // Scheduled
  const [scheduled, setScheduled] = useState<WaScheduledItem[]>([])
  const [schedPhone, setSchedPhone] = useState('')
  const [schedBody, setSchedBody] = useState('')
  const [schedWhen, setSchedWhen] = useState('')
  const [schedMedia, setSchedMedia] = useState<WaAttachedMedia | null>(null)

  // AI Auto-Responder & FAQs
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiNickname, setAiNickname] = useState('AI Sales Assistant')
  const [aiInstructions, setAiInstructions] = useState('')
  const [faqs, setFaqs] = useState<WaFaqItem[]>([])
  const [faqQ, setFaqQ] = useState('')
  const [faqA, setFaqA] = useState('')
  const [testPrompt, setTestPrompt] = useState('Hi, what are your pricing plans?')
  const [testReply, setTestReply] = useState<string | null>(null)

  // Ops: Labels, Tickets, Webhooks
  const [labels, setLabels] = useState<WaLabelItem[]>([])
  const [newLabelName, setNewLabelName] = useState('')
  const [tickets, setTickets] = useState<WaTicketItem[]>([])
  const [newTicketSubject, setNewTicketSubject] = useState('')
  const [webhooks, setWebhooks] = useState<WaWebhookItem[]>([])
  const [newWebhookUrl, setNewWebhookUrl] = useState('')
  const [signingKey, setSigningKey] = useState<string | null>(null)

  // Broadcasts & Anti-Ban Drip
  const [broadcasts, setBroadcasts] = useState<WaBroadcastItem[]>([])
  const [leadLists, setLeadLists] = useState<LeadListOption[]>([])
  const [bcastName, setBcastName] = useState('Q1 Decision-Maker WhatsApp Drip')
  const [bcastListId, setBcastListId] = useState('')
  const [bcastManualCsv, setBcastManualCsv] = useState(
    '919876543210, Elena, NordPay EU\n6591234567, Marcus, CloudLedger SG',
  )
  const [bcastDailyCap, setBcastDailyCap] = useState(50)
  const [bcastTemplate, setBcastTemplate] = useState(
    'Hi {{firstName}}! Quick note regarding {{company}} — open to a 15-min treasury automation walkthrough this week? (Reply STOP to opt out)',
  )
  const [bcastMedia, setBcastMedia] = useState<WaAttachedMedia | null>(null)

  const chatComposeRef = useRef<HTMLTextAreaElement | null>(null)
  const bcastComposeRef = useRef<HTMLTextAreaElement | null>(null)
  const chatSnippetPicker = useSnippetPicker({
    textareaRef: chatComposeRef,
    value: composeText,
    onChange: setComposeText,
  })
  const bcastSnippetPicker = useSnippetPicker({
    textareaRef: bcastComposeRef,
    value: bcastTemplate,
    onChange: setBcastTemplate,
  })

  const loadHub = useCallback(async () => {
    try {
      const [anRes, phRes, chRes, scRes, aiRes, kbRes, lbRes, tkRes, whRes, skRes, bcRes, llRes, wkRes] =
        await Promise.all([
          fetch('/api/v2/wa/api/analytics'),
          fetch('/api/settings/whatsapp/phone'),
          fetch('/api/v2/wa/api/chats'),
          fetch('/api/v2/wa/api/scheduled'),
          fetch('/api/v2/wa/api/ai-agent'),
          fetch('/api/v2/wa/v1/knowledge-base'),
          fetch('/api/v2/wa/api/labels'),
          fetch('/api/v2/wa/api/tickets'),
          fetch('/api/v2/wa/api/webhooks'),
          fetch('/api/v2/wa/api/webhooks/signing-key'),
          fetch('/api/v2/wa/api/broadcasts'),
          fetch('/api/lead-lists'),
          fetch('/api/v2/wa/worker-status'),
        ])

      if (anRes.ok) {
        const j = await anRes.json()
        setAnalytics(j.data ?? null)
      }
      if (phRes.ok) {
        const j = await phRes.json()
        setPhones(Array.isArray(j) ? j : (j.data ?? []))
      }
      if (chRes.ok) {
        const j = await chRes.json()
        const list: WaChatSummary[] = j.data?.chats ?? []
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
          setSelectedChatId((prev) => prev ?? list[0]?.chat_id ?? null)
        }
      }
      if (scRes.ok) {
        const j = await scRes.json()
        setScheduled(j.data ?? [])
      }
      if (aiRes.ok) {
        const j = await aiRes.json()
        if (j.data) {
          setAiEnabled(Boolean(j.data.enabled))
          setAiNickname(j.data.nickname || 'AI Sales Assistant')
          setAiInstructions(j.data.instructions || '')
        }
      }
      if (kbRes.ok) {
        const j = await kbRes.json()
        setFaqs(j.data ?? [])
      }
      if (lbRes.ok) {
        const j = await lbRes.json()
        setLabels(j.data ?? [])
      }
      if (tkRes.ok) {
        const j = await tkRes.json()
        setTickets(j.data ?? [])
      }
      if (whRes.ok) {
        const j = await whRes.json()
        setWebhooks(j.data ?? [])
      }
      if (skRes.ok) {
        const j = await skRes.json()
        setSigningKey(j.data?.signing_key ?? null)
      }
      if (bcRes.ok) {
        const j = await bcRes.json()
        setBroadcasts(j.data ?? [])
      }
      if (llRes.ok) {
        const j = await llRes.json()
        if (Array.isArray(j)) setLeadLists(j)
      }
      if (wkRes.ok) {
        const j = await wkRes.json()
        setWorkerStatus(j.data ?? null)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadHub()
  }, [loadHub])

  const loadChatMessages = useCallback(async (chatId: string) => {
    setMessagesLoading(true)
    try {
      const res = await fetch(`/api/v2/wa/v1/messages?chat_id=${encodeURIComponent(chatId)}&limit=100`)
      if (!res.ok) return
      const j = await res.json()
      const list: WaMessageItem[] = j.data?.messages ?? []
      setMessages([...list].reverse())
    } finally {
      setMessagesLoading(false)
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
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        toast({
          title: 'WhatsApp error',
          description: json.message || 'Could not send message',
          variant: 'error',
        })
        return
      }

      const payload = json.data
      if (payload.ok) {
        toast({
          title: 'WhatsApp Sent Automatically!',
          description: `Delivered via ${payload.mode === 'baileys_embedded' ? 'connected QR session' : 'WhatsApp gateway'}.`,
          variant: 'success',
        })
        setComposeText('')
        setChatMedia(null)
        setSelectedChatId(payload.chatId)
        await loadHub()
        await loadChatMessages(payload.chatId)
        return
      }

      // Seamless wa.me fallback when no live QR socket is active
      if (payload.waMeUrl) {
        window.open(payload.waMeUrl, '_blank', 'noopener,noreferrer')
        await fetch('/api/v2/wa/record-manual-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            toPhone: payload.cleanPhone,
            message: composeText,
            mediaUrl: chatMedia?.mediaUrl ?? null,
            mediaType: chatMedia?.mediaType ?? null,
            mediaFilename: chatMedia?.mediaFilename ?? null,
          }),
        })
        toast({
          title: 'Opened in WhatsApp & Logged!',
          description:
            'No live QR phone socket active — opened pre-filled in WhatsApp Web/App and recorded in chat history.',
          variant: 'success',
        })
        setComposeText('')
        setChatMedia(null)
        setSelectedChatId(payload.chatId)
        await loadHub()
        await loadChatMessages(payload.chatId)
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleAddPhone() {
    setBusy('add_phone')
    try {
      const res = await fetch('/api/settings/whatsapp/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create' }),
      })
      const json = await res.json()
      if (!res.ok) {
        toast({ title: 'Could not create phone slot', description: json.error, variant: 'error' })
        return
      }
      const created: WaPhone | undefined = json.data
      if (created?.qr_code_data_url) {
        setQrByPhone((prev) => ({ ...prev, [created.phone_id]: created.qr_code_data_url! }))
      }
      toast({
        title: 'WhatsApp Session Created',
        description: 'Click Show QR or Pairing Code to link your WhatsApp device.',
        variant: 'success',
      })
      await loadHub()
    } finally {
      setBusy(null)
    }
  }

  async function handleFetchQr(phoneId: string) {
    setBusy(`qr_${phoneId}`)
    try {
      const res = await fetch(`/api/settings/whatsapp/phone/qr?phone=${encodeURIComponent(phoneId)}`)
      const json = await res.json()
      if (!res.ok || !json.dataUrl) {
        toast({
          title: 'QR not ready yet',
          description:
            json.error ||
            'Note: Live Baileys QR sockets require Docker / persistent Node server. On serverless Vercel, 1-Click WhatsApp Web (wa.me) works automatically!',
          variant: 'error',
        })
        return
      }
      setQrByPhone((prev) => ({ ...prev, [phoneId]: json.dataUrl }))
    } finally {
      setBusy(null)
    }
  }

  async function handleRequestPairing(phoneId: string) {
    if (!pairingNumber.trim()) return
    setBusy(`pair_${phoneId}`)
    try {
      const res = await fetch('/api/settings/whatsapp/phone/pairing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: phoneId, phoneNumber: pairingNumber }),
      })
      const json = await res.json()
      if (!res.ok || !json.code) {
        toast({
          title: 'Pairing code unavailable',
          description: json.error || 'Ensure server is running persistent Node/Docker runtime.',
          variant: 'error',
        })
        return
      }
      setPairingCode(json.code)
    } finally {
      setBusy(null)
    }
  }

  async function handlePhoneAction(action: 'restart' | 'reset' | 'delete', phoneId: string) {
    setBusy(`${action}_${phoneId}`)
    try {
      await fetch('/api/settings/whatsapp/phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, phone: phoneId }),
      })
      await loadHub()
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
        }),
      })
      if (res.ok) {
        setSchedPhone('')
        setSchedBody('')
        setSchedWhen('')
        setSchedMedia(null)
        toast({ title: 'Scheduled WhatsApp Queued', variant: 'success' })
        await loadHub()
      }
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
        }),
      })
      if (res.ok) {
        toast({ title: 'Saved WhatsApp AI Auto-Responder', variant: 'success' })
      }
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
      const json = await res.json()
      if (res.ok && json.data?.reply) {
        setTestReply(json.data.reply)
      }
    } finally {
      setBusy(null)
    }
  }

  async function handleAddFaq(e: React.FormEvent) {
    e.preventDefault()
    if (!faqQ.trim() || !faqA.trim()) return
    await fetch('/api/v2/wa/v1/knowledge-base/faq/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: faqQ, answer: faqA }),
    })
    setFaqQ('')
    setFaqA('')
    await loadHub()
  }

  async function handleCreateBroadcast(e: React.FormEvent) {
    e.preventDefault()
    if (!bcastTemplate.trim() && !bcastMedia) return
    setBusy('bcast_create')
    try {
      const manualPhones = bcastManualCsv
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
          dailyCap: bcastDailyCap,
          minJitterSec: 20,
          maxJitterSec: 45,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        toast({
          title: 'Broadcast could not start',
          description: json.message || 'Provide at least one valid phone number.',
          variant: 'error',
        })
        return
      }
      setBcastMedia(null)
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

  async function handleLaunchNextBroadcastWaMe(b: WaBroadcastItem) {
    if (!b.nextPending) return
    setBusy(`bcast_next_${b.id}`)
    try {
      window.open(b.nextPending.waMeUrl, '_blank', 'noopener,noreferrer')
      const res = await fetch(
        `/api/v2/wa/api/broadcasts/recipient/${encodeURIComponent(b.nextPending.id)}/mark-sent`,
        { method: 'POST' },
      )
      if (res.ok) {
        toast({
          title: `Sent to ${b.nextPending.recipientName || `+${b.nextPending.phone}`}!`,
          description: 'Logged in Unified Inbox & advanced broadcast queue.',
          variant: 'success',
        })
        await loadHub()
      }
    } finally {
      setBusy(null)
    }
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

          <button
            type="button"
            onClick={() => void loadHub()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:bg-gray-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {/* Collapsible 24/7 Unattended Worker Status & Setup Drawer */}
        {showWorkerDrawer && (
          <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="w-4 h-4 text-indigo-600" />
                <span className="text-sm font-bold text-gray-900 dark:text-white">
                  24/7 Unattended Baileys Worker &amp; Neon PostgreSQL Command Bus
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    workerStatus?.online
                      ? 'bg-emerald-200 text-emerald-900'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {workerStatus?.online ? 'Worker Heartbeat Active' : 'Serverless wa.me Fallback Active'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowWorkerDrawer(false)}
                className="text-xs font-semibold text-gray-500 hover:text-gray-800 cursor-pointer"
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
                    <div className="text-[10px] font-bold text-gray-500 uppercase">{item.label}</div>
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-gray-100 hover:bg-indigo-100 text-gray-700 cursor-pointer shrink-0"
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
              <div className="text-xs text-gray-500">{k.label}</div>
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
                    : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-800 hover:bg-gray-50'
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
            {/* Left: Chat List + New Recipient */}
            <div className="lg:col-span-4 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                  WhatsApp Threads ({chats.length})
                </h2>
                <button
                  type="button"
                  onClick={() => setSelectedChatId(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-900/60 transition cursor-pointer"
                >
                  + New Message
                </button>
              </div>

              <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
                {chats.length === 0 ? (
                  <p className="text-xs text-gray-500 py-8 text-center">
                    No WhatsApp threads yet — send your first message on the right!
                  </p>
                ) : (
                  chats.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedChatId(c.chat_id)}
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
                        <span className="text-[10px] text-gray-400 capitalize">{c.status}</span>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        {c.last_message || c.chat_id}
                      </p>
                    </button>
                  ))
                )}
              </div>
            </div>

            {/* Right: Conversation View + Composer */}
            <div className="lg:col-span-8 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 flex flex-col justify-between gap-4 min-h-[460px]">
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-gray-100 dark:border-gray-800 pb-3">
                  {selectedChatId ? (
                    <div>
                      <div className="text-sm font-bold text-gray-900 dark:text-white">
                        {selectedChatId.replace(/@.+$/, '')}
                      </div>
                      <div className="text-[11px] text-gray-500 font-mono">{selectedChatId}</div>
                    </div>
                  ) : (
                    <div className="w-full">
                      <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                        Recipient WhatsApp Number (with country code, e.g. 919876543210 or 14155552671)
                      </label>
                      <input
                        type="tel"
                        value={toPhoneInput}
                        onChange={(e) => setToPhoneInput(e.target.value)}
                        placeholder="919876543210"
                        className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                      />
                    </div>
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
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-gray-400 font-medium">Quick /slash templates:</span>
                  {STARTER_QUICK_REPLIES.map((q) => (
                    <button
                      key={q.slash}
                      type="button"
                      onClick={() =>
                        setComposeText(
                          q.body
                            .replace(/\{\{firstName\}\}/g, 'there')
                            .replace(/\{\{company\}\}/g, 'your team'),
                        )
                      }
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
                    className="flex-1 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3.5 py-2.5 text-xs"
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
                <p className="text-xs text-gray-500 mt-0.5">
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
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                    Import Lead List (optional)
                  </label>
                  <select
                    value={bcastListId}
                    onChange={(e) => setBcastListId(e.target.value)}
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-2 text-xs"
                  >
                    <option value="">Manual list below</option>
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
                    className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                  Recipients (<code className="font-mono">phone, firstName, company</code> — one per line)
                </label>
                <textarea
                  rows={3}
                  value={bcastManualCsv}
                  onChange={(e) => setBcastManualCsv(e.target.value)}
                  placeholder="919876543210, Elena, NordPay EU"
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs font-mono"
                />
              </div>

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
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-gray-100 hover:bg-emerald-50 text-gray-700 border border-gray-200 cursor-pointer"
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
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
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
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                  Active &amp; Completed Broadcasts ({broadcasts.length})
                </h2>
                <span className="text-[11px] text-gray-500">
                  Auto-drips via QR socket · 1-Click Sequential Queue on Web
                </span>
              </div>

              {broadcasts.length === 0 ? (
                <p className="text-xs text-gray-500 py-10 text-center">
                  No broadcasts yet — launch your first anti-ban campaign on the left!
                </p>
              ) : (
                <div className="space-y-3">
                  {broadcasts.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-gray-200 dark:border-gray-800 p-4 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-gray-900 dark:text-white">
                            {b.name}
                          </div>
                          <div className="text-[11px] text-gray-500">
                            Sent {b.sentCount} / {b.totalRecipients} · Cap {b.dailyCap}/day · {b.minJitterSec}–{b.maxJitterSec}s jitter
                            {b.mediaFilename ? ` · 📎 ${b.mediaFilename}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            b.status === 'completed'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {b.status}
                        </span>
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
        )}

        {/* ─────────── TAB 2: CONNECTED PHONES (QR & PAIRING CODE) ─────────── */}
        {tab === 'phones' && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 max-w-2xl">
                <div className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Phone className="w-4 h-4 text-[#128C7E]" />
                  Multi-Device WhatsApp Sessions (Baileys + PostgreSQL Auth State)
                </div>
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  In Docker / persistent Node server deployments, scan a QR code or enter an 8-digit pairing code to send &amp; receive in the background. On stateless serverless (Vercel), 1-Click WhatsApp Web (<code className="font-mono">wa.me</code>) activates automatically!
                </p>
              </div>
              <button
                type="button"
                disabled={busy === 'add_phone'}
                onClick={() => void handleAddPhone()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 cursor-pointer"
              >
                {busy === 'add_phone' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                Add WhatsApp Phone
              </button>
            </div>

            {phones.length === 0 ? (
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-8 text-center text-xs text-gray-500">
                No phone sessions added yet — click <strong>Add WhatsApp Phone</strong> above to generate a QR code or pairing code.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {phones.map((p) => (
                  <div
                    key={p.phone_id}
                    className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-gray-900 dark:text-white">
                          {p.org_phone ? `+${p.org_phone}` : `Session ${p.phone_id.slice(0, 8)}`}
                        </div>
                        <div className="text-[11px] font-mono text-gray-400">{p.phone_id}</div>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          p.is_ready
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {p.is_ready ? 'CONNECTED' : p.wa_state}
                      </span>
                    </div>

                    {qrByPhone[p.phone_id] && !p.is_ready && (
                      <div className="flex flex-col items-center p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-200 dark:border-gray-800">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={qrByPhone[p.phone_id]}
                          alt="WhatsApp QR Code"
                          className="w-48 h-48 rounded-lg"
                        />
                        <span className="text-[11px] text-gray-500 mt-2">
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
                            onChange={(e) => setPairingNumber(e.target.value)}
                            placeholder="Phone with country code (e.g. 919876543210)"
                            className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRequestPairing(p.phone_id)}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white cursor-pointer"
                          >
                            Get Code
                          </button>
                        </div>
                        {(pairingCode || p.pairing_code) && (
                          <div className="text-center font-mono text-lg font-extrabold tracking-widest text-indigo-600 py-1">
                            {pairingCode || p.pairing_code}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {!p.is_ready && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleFetchQr(p.phone_id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            Show QR
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPairingPhoneId(p.phone_id)
                              setPairingCode(null)
                            }}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-pointer"
                          >
                            Use Pairing Code
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handlePhoneAction('restart', p.phone_id)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-gray-200 dark:border-gray-700 cursor-pointer"
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePhoneAction('delete', p.phone_id)}
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─────────── TAB 3: SCHEDULED MESSAGES ─────────── */}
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
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
              />
              <input
                type="datetime-local"
                required
                value={schedWhen}
                onChange={(e) => setSchedWhen(e.target.value)}
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
              />
              <textarea
                rows={4}
                value={schedBody}
                onChange={(e) => setSchedBody(e.target.value)}
                placeholder="Message text…"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
              />
              <WhatsAppMediaBar value={schedMedia} onChange={setSchedMedia} compact />
              <button
                type="submit"
                disabled={busy === 'sched'}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-[#25D366] text-slate-950 cursor-pointer"
              >
                Schedule WhatsApp Message
              </button>
            </form>

            <div className="lg:col-span-7 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-3">
              <h2 className="text-sm font-bold text-gray-900 dark:text-white">
                Scheduled Queue ({scheduled.length})
              </h2>
              {scheduled.length === 0 ? (
                <p className="text-xs text-gray-500 py-8 text-center">No scheduled messages.</p>
              ) : (
                <div className="space-y-2">
                  {scheduled.map((s) => (
                    <div
                      key={s.id}
                      className="rounded-xl border border-gray-100 dark:border-gray-800 p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-gray-900 dark:text-white truncate">
                          To: {s.chatId.replace(/@.+$/, '')} ·{' '}
                          <span className="font-normal text-gray-500">
                            {new Date(s.scheduledAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-gray-600 dark:text-gray-400 truncate mt-0.5">{s.message}</p>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 dark:bg-gray-800 capitalize">
                        {s.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ─────────── TAB 4: AI AUTO-RESPONDER & FAQ KNOWLEDGE BASE ─────────── */}
        {tab === 'ai' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-500" />
                  WhatsApp AI Auto-Responder
                </h2>
                <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={aiEnabled}
                    onChange={(e) => setAiEnabled(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  Enabled
                </label>
              </div>

              <input
                type="text"
                value={aiNickname}
                onChange={(e) => setAiNickname(e.target.value)}
                placeholder="Assistant display name"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
              />
              <textarea
                rows={4}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="Instructions (e.g. Qualify inbound leads, share booking link, keep replies under 60 words)…"
                className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={busy === 'ai_save'}
                onClick={() => void handleSaveAiConfig()}
                className="w-full py-2.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                Save AI Responder Settings
              </button>

              <div className="pt-3 border-t border-gray-100 dark:border-gray-800 space-y-2">
                <div className="text-xs font-bold">Test AI Reply Live</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testPrompt}
                    onChange={(e) => setTestPrompt(e.target.value)}
                    className="flex-1 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    disabled={busy === 'ai_test'}
                    onClick={() => void handleTestAi()}
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-900 dark:bg-white text-white dark:text-slate-900 cursor-pointer"
                  >
                    Test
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
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                />
                <textarea
                  rows={2}
                  value={faqA}
                  onChange={(e) => setFaqA(e.target.value)}
                  placeholder="Approved answer…"
                  className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#25D366] text-slate-950 cursor-pointer"
                >
                  + Add FAQ
                </button>
              </form>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {faqs.map((f) => (
                  <div
                    key={f.contextId}
                    className="rounded-xl border border-gray-100 dark:border-gray-800 p-3 text-xs space-y-1"
                  >
                    <div className="font-bold text-gray-900 dark:text-white">Q: {f.question}</div>
                    <div className="text-gray-600 dark:text-gray-400">A: {f.answer}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ─────────── TAB 5: LABELS, TICKETS & WEBHOOKS ─────────── */}
        {tab === 'ops' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Labels */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-[#25D366]" /> Chat Labels ({labels.length})
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="VIP, Hot Lead…"
                  className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newLabelName.trim()) return
                    await fetch('/api/v2/wa/api/labels', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: newLabelName }),
                    })
                    setNewLabelName('')
                    await loadHub()
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-[#25D366] text-slate-950 cursor-pointer"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {labels.map((l) => (
                  <span
                    key={l.id}
                    className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200"
                  >
                    {l.name}
                  </span>
                ))}
              </div>
            </div>

            {/* Support / Sales Escalation Tickets */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold flex items-center gap-1.5">
                <Ticket className="w-4 h-4 text-indigo-500" /> WhatsApp Tickets ({tickets.length})
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newTicketSubject}
                  onChange={(e) => setNewTicketSubject(e.target.value)}
                  placeholder="Ticket subject…"
                  className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newTicketSubject.trim()) return
                    await fetch('/api/v2/wa/api/tickets', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ subject: newTicketSubject }),
                    })
                    setNewTicketSubject('')
                    await loadHub()
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-indigo-600 text-white cursor-pointer"
                >
                  Create
                </button>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {tickets.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-lg border border-gray-100 dark:border-gray-800 px-2.5 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-medium">{t.subject}</span>
                    <span className="text-[10px] uppercase font-bold text-indigo-600">
                      {t.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Outbound Webhooks */}
            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 space-y-3">
              <div className="text-sm font-bold flex items-center gap-1.5">
                <Webhook className="w-4 h-4 text-amber-500" /> Signed Webhooks ({webhooks.length})
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  placeholder="https://example.com/wa-hook"
                  className="flex-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newWebhookUrl.trim()) return
                    await fetch('/api/v2/wa/api/webhooks', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ url: newWebhookUrl }),
                    })
                    setNewWebhookUrl('')
                    await loadHub()
                  }}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-500 text-white cursor-pointer"
                >
                  Add
                </button>
              </div>
              {signingKey && (
                <div className="text-[10px] font-mono text-gray-500 truncate">
                  HMAC Key: {signingKey}
                </div>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {webhooks.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg border border-gray-100 dark:border-gray-800 px-2.5 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <span className="truncate font-mono text-[11px]">{w.url}</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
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
