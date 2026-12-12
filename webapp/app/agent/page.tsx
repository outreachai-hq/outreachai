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
} from 'lucide-react'
import { NoAiProviderGate } from '@/components/NoAiProviderGate'
import { useToast } from '@/components/ToastProvider'

const STORAGE_KEY = 'outreachai_agent_chat_v1'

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

const SUGGESTED_PROMPTS = [
  'Write a cold outreach message for a SaaS founder at a Series A startup',
  'Draft a LinkedIn connection note for a VP of Engineering',
  'Create a follow-up email for someone who opened my email 3 times but didn\'t reply',
  'Generate 5 personalized openers for leads in the fintech industry',
  'Write a short InMail to a recruiter about my product',
]

function makeWelcomeMessage(text?: string): Message {
  return {
    id: 'welcome',
    role: 'assistant',
    content:
      text ??
      `Hi! I'm your AI outreach assistant 👋\n\nI can help you:\n• Write personalized cold emails and LinkedIn messages\n• Generate follow-up sequences\n• Create AI openers for your leads\n• Review and improve your outreach copy\n\nWhat would you like to write today?`,
    createdAt: new Date().toISOString(),
  }
}

function genId() {
  return Math.random().toString(36).slice(2)
}

function extractTemplateName(content: string): string {
  const firstLine = content
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').replace(/^Subject:\s*/i, '').trim())
    .find(Boolean)
  if (!firstLine) return 'AI Outreach Template'
  return firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine
}

function extractSubjectLine(content: string): string | undefined {
  const firstLine = content.split('\n').map((l) => l.trim()).find(Boolean)
  if (firstLine && /^subject:\s*/i.test(firstLine)) {
    const subj = firstLine.replace(/^subject:\s*/i, '').trim()
    return subj || undefined
  }
  return undefined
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
      <div className={`max-w-[78%] flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
        <div
          className={`px-4 py-3 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
            isUser
              ? 'bg-blue-600 text-white rounded-tr-sm'
              : 'bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-200 dark:border-gray-700 rounded-tl-sm shadow-sm'
          }`}
        >
          {msg.content}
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
              typeof m.content === 'string'
          )
        ) {
          setMessages(
            parsed.map((m) => ({
              id: m.id,
              role: m.role,
              content: m.content,
              createdAt: typeof m.createdAt === 'string' ? m.createdAt : new Date().toISOString(),
            }))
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

  // Fetch configured AI provider(s)
  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/settings/ai-keys')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: { anthropic?: boolean; openai?: boolean; gemini?: boolean } } | null) => {
        if (!data?.configured) return
        const names: string[] = []
        if (data.configured.anthropic) names.push('Anthropic Claude')
        if (data.configured.openai) names.push('OpenAI')
        if (data.configured.gemini) names.push('Google Gemini')
        if (names.length > 0) {
          setProviderLabel(names.join(' · '))
        }
      })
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
            }))
          )
        }
      })
      .catch(() => {})
  }, [status])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  function handleNewChat() {
    const reset = [makeWelcomeMessage('Hi again! What would you like to write?')]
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
        toast({ title: 'Failed to save template', description: d.error ?? 'Please try again.', variant: 'error' })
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
        toast({ title: 'Failed to add to queue', description: d.error ?? 'Please try again.', variant: 'error' })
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

    const userMsg: Message = { id: genId(), role: 'user', content, createdAt: new Date().toISOString() }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    const selectedList = leadLists.find((l) => l.id === selectedListId)
    const contextPayload = selectedList
      ? `Target Audience / Lead List: "${selectedList.name}" (${selectedList.leadCount} leads).\n\n${content}`
      : content

    try {
      const res = await fetch('/api/ai/suggest-reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadMessages: messages.slice(-6).map((m) => ({ sender: m.role === 'user' ? 'You' : 'AI', text: m.content })),
          context: contextPayload,
          leadName: selectedList ? `Prospect in ${selectedList.name}` : 'Prospect',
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
        { id: genId(), role: 'assistant', content: 'Something went wrong. Please try again.', createdAt: new Date().toISOString() },
      ])
    } finally {
      setLoading(false)
      inputRef.current?.focus()
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  if (status === 'loading') return null

  return (
    <NoAiProviderGate featureName="the AI Agent">
      <div className="flex flex-col h-[calc(100dvh-2.75rem)] overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 md:px-6 py-3.5 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 flex-shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500 to-blue-600 flex items-center justify-center shadow-sm flex-shrink-0">
              <Bot className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-gray-900 dark:text-white">AI Agent</h1>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-100 dark:bg-blue-900 dark:text-blue-200 dark:border-blue-600">
                  Beta
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                {providerLabel
                  ? `Powered by ${providerLabel} — writes outreach for you`
                  : 'AI outreach assistant — writes outreach for you'}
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
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors border border-gray-200 dark:border-gray-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              New chat
            </button>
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
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-2 h-2 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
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
                  onClick={() => sendMessage(prompt)}
                  className="text-xs px-3 py-1.5 rounded-full border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-white dark:hover:bg-gray-800 hover:border-blue-300 hover:text-blue-600 transition-colors bg-white dark:bg-gray-900 shadow-sm"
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
              placeholder="Ask me to write something… (Shift+Enter for new line)"
              className="flex-1 bg-transparent text-sm text-gray-900 dark:text-white placeholder-gray-400 resize-none outline-none max-h-36 overflow-y-auto"
              style={{ lineHeight: '1.5' }}
            />
            <button
              onClick={() => sendMessage()}
              disabled={!input.trim() || loading}
              className="w-8 h-8 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl flex items-center justify-center flex-shrink-0 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-gray-400 text-center mt-2">
            AI-generated content — always review before sending to prospects
          </p>
        </div>
      </div>
    </NoAiProviderGate>
  )
}
