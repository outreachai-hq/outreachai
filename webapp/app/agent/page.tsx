'use client'

import { useState, useRef, useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import {
  Bot,
  Send,
  Sparkles,
  RefreshCw,
  Lightbulb,
  Copy,
  Check,
  BookmarkPlus,
  ListOrdered,
  Users,
  Loader2,
  TrendingUp,
  Phone,
  Flame,
  MessageCircle,
  CalendarCheck,
} from 'lucide-react'
import { BuiltInAiStatusBanner } from '@/components/NoAiProviderGate'
import { useToast } from '@/components/ToastProvider'

const STORAGE_KEY = 'outreachai_agent_chat_v2'

interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

interface LeadListOption {
  id: string
  name: string
  leadCount: number
}

interface AgentCapabilities {
  pipeline: { count: number; openValue: number }
  calls: { count: number }
  leads: { count: number; hotCount: number }
  whatsapp: { chatCount: number }
  booked: { status: string; meetingsVerified: number; balanceUsd: number }
}

const SUGGESTED_PROMPTS = [
  'Summarize my pipeline and recent calls',
  'Which hot leads replied recently and who should I prioritize today?',
  'Check my WhatsApp threads and draft a concise WhatsApp follow-up',
  'Show my Booked Agent outcomes, verified meetings, and credit balance',
  'Write a cold outreach message for a SaaS founder at a Series A startup',
  'Draft a LinkedIn connection note for a VP of Engineering',
]

function makeWelcomeMessage(text?: string): Message {
  return {
    id: 'welcome',
    role: 'assistant',
    content:
      text ??
      `Hi! I'm your live **AI Sales Agent & Workspace Copilot** 👋\n\nI have real-time access to your workspace and can help you:\n• Summarize **Pipeline** deals, open value, and closed-won revenue\n• Analyze recent **Calls**, **Hot Leads**, **WhatsApp** threads, and **Booked** outcomes\n• Write personalized cold emails, LinkedIn DMs, WhatsApp follow-ups, and AI openers\n\nClick a capability pill or prompt below, or ask me anything!`,
    createdAt: new Date().toISOString(),
  }
}

function genId() {
  return Math.random().toString(36).slice(2)
}

function extractTemplateName(content: string): string {
  const firstLine = content
    .split('\n')
    .map((l) =>
      l
        .replace(/^#+\s*/, '')
        .replace(/\*\*/g, '')
        .replace(/^Subject:\s*/i, '')
        .trim(),
    )
    .find(Boolean)
  if (!firstLine) return 'AI Outreach Template'
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine
}

function extractSubjectLine(content: string): string | undefined {
  const firstLine = content
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean)
  if (firstLine && /^subject:\s*/i.test(firstLine)) {
    const subj = firstLine.replace(/^subject:\s*/i, '').trim()
    return subj || undefined
  }
  return undefined
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-gray-900 dark:text-white">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-900 font-mono text-xs text-indigo-700 dark:text-indigo-300"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    return <span key={idx}>{part}</span>
  })
}

function FormattedAssistantContent({ content }: { content: string }) {
  const lines = content.split('\n')
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={i} className="h-1.5" />
        if (trimmed.startsWith('### ')) {
          return (
            <h3
              key={i}
              className="text-sm font-bold text-gray-900 dark:text-white pt-1"
            >
              {renderInlineMarkdown(trimmed.slice(4))}
            </h3>
          )
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="text-blue-500 mt-0.5">•</span>
              <span className="flex-1">{renderInlineMarkdown(trimmed.slice(2))}</span>
            </div>
          )
        }
        return (
          <p key={i} className="leading-relaxed">
            {renderInlineMarkdown(line)}
          </p>
        )
      })}
    </div>
  )
}

function MessageBubble({
  msg,
  onCopy,
  onSaveTemplate,
  onSendToQueue,
  copied,
  savingTemplate,
  sendingToQueue,
}: {
  msg: Message
  onCopy: (msg: Message) => void
  onSaveTemplate: (msg: Message) => void
  onSendToQueue: (msg: Message) => void
  copied: boolean
  savingTemplate: boolean
  sendingToQueue: boolean
}) {
  const isUser = msg.role === 'user'
  const showActions = msg.role === 'assistant' && msg.id !== 'welcome'

  return (
    <div className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      <div
        className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-white text-xs font-bold ${
          isUser ? 'bg-blue-600' : 'bg-gradient-to-br from-purple-500 to-blue-600'
        }`}
      >
        {isUser ? 'U' : <Bot className="w-4 h-4" />}
      </div>

      {/* Bubble + Quick Actions */}
      <div className={`max-w-[80%] flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
        <div
          className={`px-4 py-3 rounded-2xl text-sm leading-relaxed ${
            isUser
              ? 'bg-blue-600 text-white rounded-tr-sm whitespace-pre-wrap'
              : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700 rounded-tl-sm shadow-sm'
          }`}
        >
          {isUser ? msg.content : <FormattedAssistantContent content={msg.content} />}
        </div>

        {showActions && (
          <div className="flex items-center gap-1.5 flex-wrap mt-1.5 pl-1">
            <button
              type="button"
              onClick={() => onCopy(msg)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-gray-600 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-md hover:bg-gray-50 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white transition-colors"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>

            <button
              type="button"
              onClick={() => onSaveTemplate(msg)}
              disabled={savingTemplate}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-gray-600 dark:text-gray-300 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-md hover:bg-gray-50 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white transition-colors disabled:opacity-50"
            >
              {savingTemplate ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <BookmarkPlus className="w-3 h-3" />
              )}
              Save as Template
            </button>

            <button
              type="button"
              onClick={() => onSendToQueue(msg)}
              disabled={sendingToQueue}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors disabled:opacity-50"
            >
              {sendingToQueue ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <ListOrdered className="w-3 h-3" />
              )}
              Send to Outreach Queue
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

export default function AgentPage() {
  const { status } = useSession()
  const router = useRouter()
  const { toast } = useToast()

  const [messages, setMessages] = useState<Message[]>(() => [makeWelcomeMessage()])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [providerLabel, setProviderLabel] = useState<string | null>(null)
  const [capabilities, setCapabilities] = useState<AgentCapabilities | null>(null)
  const [leadLists, setLeadLists] = useState<LeadListOption[]>([])
  const [selectedListId, setSelectedListId] = useState<string>('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [savingTemplateId, setSavingTemplateId] = useState<string | null>(null)
  const [queueingId, setQueueingId] = useState<string | null>(null)

  const hydratedRef = useRef(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
  }, [status, router])

  // Hydrate persisted chat history from localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every(
            (m) =>
              m &&
              typeof m.id === 'string' &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string',
          )
        ) {
          setMessages(
            parsed.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
            })),
          )
        }
      }
    } catch {
      // ignore corrupted localStorage
    } finally {
      hydratedRef.current = true
    }
  }, [])

  // Persist chat messages to localStorage whenever they change
  useEffect(() => {
    if (!hydratedRef.current) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(messages))
    } catch {
      // ignore storage quota errors
    }
  }, [messages])

  // Fetch live workspace capability counts + configured AI provider(s)
  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/ai/agent')
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            configuredProviders?: string[]
            capabilities?: AgentCapabilities
          } | null,
        ) => {
          if (!data) return
          if (data.capabilities) {
            setCapabilities(data.capabilities)
          }
          if (Array.isArray(data.configuredProviders) && data.configuredProviders.length > 0) {
            const labels: Record<string, string> = {
              anthropic: 'Anthropic Claude',
              openai: 'OpenAI',
              gemini: 'Google Gemini',
            }
            setProviderLabel(
              data.configuredProviders.map((p) => labels[p] || p).join(' · '),
            )
          }
        },
      )
      .catch(() => {})
  }, [status])

  // Fetch user's lead lists for target audience context
  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/lead-lists')
      .then((r) => (r.ok ? r.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setLeadLists(
            data.map((l) => ({
              id: String(l.id),
              name: String(l.name),
              leadCount: Number(l.leadCount ?? 0),
            })),
          )
        }
      })
      .catch(() => {})
  }, [status])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  function handleNewChat() {
    const reset = [makeWelcomeMessage('Hi again! Ask me about your pipeline, calls, leads, WhatsApp, or outreach drafts.')]
    setMessages(reset)
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
  }

  async function handleCopy(msg: Message) {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedId(msg.id)
      toast({ title: 'Copied to clipboard', variant: 'success', durationMs: 2500 })
      setTimeout(() => {
        setCopiedId((curr) => (curr === msg.id ? null : curr))
      }, 2000)
    } catch {
      toast({ title: 'Copy failed', description: 'Could not access clipboard.', variant: 'error' })
    }
  }

  async function handleSaveTemplate(msg: Message) {
    if (savingTemplateId) return
    setSavingTemplateId(msg.id)
    try {
      const name = extractTemplateName(msg.content)
      const subject = extractSubjectLine(msg.content)
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          message: msg.content,
          ...(subject ? { subject } : {}),
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        toast({
          title: 'Failed to save template',
          description: d.error ?? 'Please try again.',
          variant: 'error',
        })
        return
      }
      toast({
        title: 'Saved as template',
        description: `"${name}" is now available in Templates.`,
        variant: 'success',
      })
    } catch {
      toast({ title: 'Failed to save template', description: 'Network error.', variant: 'error' })
    } finally {
      setSavingTemplateId(null)
    }
  }

  async function handleSendToQueue(msg: Message) {
    if (queueingId) return
    setQueueingId(msg.id)
    try {
      const subject = extractSubjectLine(msg.content)
      const res = await fetch('/api/drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'email',
          body: msg.content,
          ...(subject ? { subject } : {}),
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        toast({
          title: 'Failed to add to queue',
          description: d.error ?? 'Please try again.',
          variant: 'error',
        })
        return
      }
      toast({
        title: 'Sent to Outreach Queue',
        description: 'Review, edit, and send it from your Outreach Queue.',
        variant: 'success',
        action: {
          label: 'Open Queue',
          onClick: () => router.push('/outreach-queue'),
        },
      })
    } catch {
      toast({ title: 'Failed to add to queue', description: 'Network error.', variant: 'error' })
    } finally {
      setQueueingId(null)
    }
  }

  async function sendMessage(text?: string) {
    const content = (text ?? input).trim()
    if (!content || loading) return

    const userMsg: Message = {
      id: genId(),
      role: 'user',
      content,
      createdAt: new Date().toISOString(),
    }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    const selectedList = leadLists.find((l) => l.id === selectedListId)

    try {
      const res = await fetch('/api/ai/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: content,
          history: messages
            .filter((m) => m.id !== 'welcome')
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.content })),
          leadListId: selectedListId || undefined,
          leadListName: selectedList
            ? `${selectedList.name} (${selectedList.leadCount} leads)`
            : undefined,
        }),
      })

      let assistantText = "I'm having trouble connecting right now. Please try again."
      if (res.ok) {
        const data = await res.json()
        assistantText = data.reply ?? assistantText
      }

      const assistantMsg: Message = {
        id: genId(),
        role: 'assistant',
        content: assistantText,
        createdAt: new Date().toISOString(),
      }
      setMessages((prev) => [...prev, assistantMsg])
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: genId(),
          role: 'assistant',
          content: 'Something went wrong. Please try again.',
          createdAt: new Date().toISOString(),
        },
      ])
    } finally {
      setLoading(false)
      inputRef.current?.focus()
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendMessage()
    }
  }

  if (status === 'loading') return null

  const capabilityPills = [
    {
      label: 'Pipeline',
      badge: capabilities ? String(capabilities.pipeline.count) : null,
      icon: TrendingUp,
      prompt: 'Summarize my pipeline deals, open value, and closed-won revenue',
    },
    {
      label: 'Calls',
      badge: capabilities ? String(capabilities.calls.count) : null,
      icon: Phone,
      prompt: 'Summarize my recent calls, durations, and call outcomes',
    },
    {
      label: 'Leads',
      badge: capabilities ? String(capabilities.leads.count) : null,
      icon: Flame,
      prompt: 'Which hot leads replied recently and who should I prioritize today?',
    },
    {
      label: 'WhatsApp',
      badge: capabilities ? String(capabilities.whatsapp.chatCount) : null,
      icon: MessageCircle,
      prompt: 'Check my WhatsApp threads and draft a concise WhatsApp follow-up',
    },
    {
      label: 'Booked',
      badge: capabilities ? `${capabilities.booked.meetingsVerified} mtgs` : null,
      icon: CalendarCheck,
      prompt: 'Show my Booked Agent status, verified meetings, and credit balance',
    },
  ]

  return (
    <div className="flex flex-col h-[calc(100dvh-2.75rem)] overflow-hidden">
      <BuiltInAiStatusBanner />

      {/* Header */}
      <div className="px-4 md:px-6 py-3.5 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 flex-shrink-0 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500 to-blue-600 flex items-center justify-center shadow-sm flex-shrink-0">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-gray-900 dark:text-white">
                  AI Sales Agent
                </h1>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                  Live Workspace Copilot
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {providerLabel
                  ? `Powered by ${providerLabel} + Live Workspace Telemetry`
                  : 'Built-in Workspace Intelligence — connected to Pipeline, Calls, Leads, WhatsApp & Booked'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Optional Target Audience / Lead List selector */}
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
              <Users className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
              <label htmlFor="agent-lead-list" className="sr-only">
                Target Audience / Lead List
              </label>
              <select
                id="agent-lead-list"
                value={selectedListId}
                onChange={(e) => setSelectedListId(e.target.value)}
                className="bg-transparent text-xs font-medium text-gray-700 dark:text-gray-200 focus:outline-none max-w-[190px]"
              >
                <option value="">Target audience: General</option>
                {leadLists.map((list) => (
                  <option key={list.id} value={list.id}>
                    {list.name} ({list.leadCount} leads)
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={handleNewChat}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors border border-gray-200 dark:border-gray-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              New chat
            </button>
          </div>
        </div>

        {/* Live Capability Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <span className="text-[11px] font-medium text-gray-400 mr-1 shrink-0">
            Live tools:
          </span>
          {capabilityPills.map((cap) => {
            const Icon = cap.icon
            return (
              <button
                key={cap.label}
                type="button"
                disabled={loading}
                onClick={() => void sendMessage(cap.prompt)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-gray-50 hover:bg-blue-50 dark:bg-gray-900 dark:hover:bg-blue-950/50 text-gray-700 hover:text-blue-700 dark:text-gray-200 dark:hover:text-blue-300 border border-gray-200 dark:border-gray-800 hover:border-blue-300 transition-colors shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Icon className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                <span>{cap.label}</span>
                {cap.badge !== null && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700">
                    {cap.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 md:px-6 py-6 space-y-4 bg-gray-50 dark:bg-gray-950">
        {messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            msg={msg}
            onCopy={handleCopy}
            onSaveTemplate={handleSaveTemplate}
            onSendToQueue={handleSendToQueue}
            copied={copiedId === msg.id}
            savingTemplate={savingTemplateId === msg.id}
            sendingToQueue={queueingId === msg.id}
          />
        ))}

        {loading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-blue-600 flex-shrink-0 flex items-center justify-center">
              <Bot className="w-4 h-4 text-white" />
            </div>
            <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm">
              <div className="flex gap-1">
                <span
                  className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                  style={{ animationDelay: '0ms' }}
                />
                <span
                  className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                  style={{ animationDelay: '150ms' }}
                />
                <span
                  className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                  style={{ animationDelay: '300ms' }}
                />
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Suggestions (shown when only 1 message) */}
      {messages.length === 1 && (
        <div className="px-4 md:px-6 pb-3 bg-gray-50 dark:bg-gray-950 flex-shrink-0">
          <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5" />
            Try a prompt
          </p>
          <div className="flex flex-wrap gap-2">
            {SUGGESTED_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                onClick={() => void sendMessage(prompt)}
                className="text-xs px-3 py-1.5 rounded-full border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-800 hover:border-blue-300 hover:text-blue-600 transition-colors bg-white dark:bg-gray-900 shadow-sm cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input */}
      <div className="px-4 md:px-6 pb-5 pt-3 bg-white dark:bg-gray-950 border-t border-gray-200 dark:border-gray-800 flex-shrink-0">
        {selectedListId && (
          <div className="mb-2 flex items-center gap-1.5 text-[11px] text-blue-600 dark:text-blue-400">
            <Users className="w-3 h-3" />
            <span>
              Writing for target list:{' '}
              <strong>{leadLists.find((l) => l.id === selectedListId)?.name}</strong>
            </span>
          </div>
        )}
        <div className="flex items-end gap-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500 transition-all">
          <Sparkles className="w-4 h-4 text-purple-500 flex-shrink-0 mb-0.5" />
          <textarea
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about your pipeline, calls, hot leads, WhatsApp, or request outreach copy…"
            className="flex-1 bg-transparent text-sm text-gray-900 dark:text-white placeholder-gray-400 resize-none outline-none max-h-36 overflow-y-auto"
            style={{ lineHeight: '1.5' }}
          />
          <button
            onClick={() => void sendMessage()}
            disabled={!input.trim() || loading}
            aria-label="Send message"
            className="w-8 h-8 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl flex items-center justify-center flex-shrink-0 transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
        <p className="text-[11px] text-gray-400 text-center mt-2">
          Grounded in live OutreachAI workspace metrics — always review drafts before sending to prospects
        </p>
      </div>
    </div>
  )
}
