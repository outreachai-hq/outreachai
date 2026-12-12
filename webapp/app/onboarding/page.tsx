'use client'

import { useEffect, useState, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Zap,
  Loader2,
  Upload,
  ArrowLeft,
  CheckCircle2,
  Sparkles,
  Mail,
  KeyRound,
  ExternalLink,
  Rocket,
  Puzzle,
} from 'lucide-react'
import { useToast } from '@/components/ToastProvider'

// ─── Constants ────────────────────────────────────────────────────────────────

const GOALS = [
  { id: 'email_campaigns', label: 'Send email campaigns', icon: '✉️' },
  { id: 'linkedin_outreach', label: 'Automate LinkedIn outreach', icon: '🔗' },
  { id: 'multi_channel', label: 'Run advanced multi-channel sequences', icon: '🔀' },
  { id: 'lead_database', label: 'Find leads in the Lead Database', icon: '🎯' },
  { id: 'enrich_leads', label: 'Enrich leads with AI', icon: '🤖' },
  { id: 'unknown', label: "I don't know yet", icon: '🤔' },
]

interface SmtpPreset {
  id: 'gmail' | 'outlook' | 'zoho' | 'custom'
  label: string
  host: string
  port: string
  hint: string
}

const SMTP_PRESETS: SmtpPreset[] = [
  {
    id: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: '587',
    hint: 'Use a 16-character Google App Password (Google Account → Security → 2-Step Verification → App passwords), not your regular Gmail password.',
  },
  {
    id: 'outlook',
    label: 'Outlook / 365',
    host: 'smtp.office365.com',
    port: '587',
    hint: 'Ensure Authenticated SMTP is enabled in Microsoft 365, and use an App Password if multi-factor authentication is enabled.',
  },
  {
    id: 'zoho',
    label: 'Zoho',
    host: 'smtp.zoho.com',
    port: '587',
    hint: 'Generate an App-Specific Password in Zoho Accounts → Security → App Passwords (use smtp.zoho.eu for EU accounts).',
  },
  {
    id: 'custom',
    label: 'Custom SMTP',
    host: '',
    port: '587',
    hint: 'Enter your mail server’s SMTP host, port (587 for STARTTLS or 465 for SSL), and credentials.',
  },
]

type AiProviderId = 'anthropic' | 'openai' | 'gemini'

const AI_PROVIDERS: {
  id: AiProviderId
  label: string
  placeholder: string
  docsUrl: string
  badge?: string
}[] = [
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    placeholder: 'sk-ant-api03-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    badge: 'Recommended',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    placeholder: 'sk-proj-...',
    docsUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    placeholder: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
  },
]

const SEQUENCE_TEMPLATES = [
  {
    id: 'linkedin_cold',
    name: 'LinkedIn Cold Outreach',
    icon: '🤝',
    steps: 4,
    days: 14,
    steps_data: [
      { type: 'visit_profile', waitDays: 0, name: 'Visit profile' },
      { type: 'connection_request', waitDays: 1, message: 'Hi {{firstName}}, I work on {{if company}}outreach solutions for {{company}}{{else}}AI-powered outreach tools{{end}}. Would love to connect!', name: 'Connect' },
      { type: 'wait_until_accepted', waitDays: 3, name: 'Wait for acceptance' },
      { type: 'chat_message', waitDays: 1, message: 'Thanks for connecting, {{firstName}}! I noticed you work at {{company}} — we help teams like yours cut outreach time by 60% using AI. Would a 15-min call make sense?', name: 'Follow up' },
    ],
  },
  {
    id: 'email_outreach',
    name: 'Email Outreach',
    icon: '✉️',
    steps: 3,
    days: 7,
    steps_data: [
      { type: 'email', waitDays: 0, subject: 'Quick question, {{firstName}}', message: 'Hi {{firstName}},\n\n{{if aiOpener}}{{aiOpener}}\n\n{{end}}I help {{if company}}teams like {{company}}{{else}}sales teams{{end}} close more deals with AI-powered outreach.\n\nWorth a 15-min call this week?\n\nBest,\n{{name}}', name: 'First email' },
      { type: 'email', waitDays: 3, subject: 'Re: Quick question, {{firstName}}', message: 'Hi {{firstName}},\n\nJust bumping this up — did you get a chance to look?\n\nHappy to share a quick demo if helpful.\n\nBest,\n{{name}}', name: 'Follow up' },
      { type: 'email', waitDays: 7, subject: 'Last note — {{firstName}}', message: "Hi {{firstName}},\n\nI'll leave you alone after this — but if the timing ever makes sense, just reply and we'll set something up.\n\nBest,\n{{name}}", name: 'Final bump' },
    ],
  },
  {
    id: 'multi_channel',
    name: 'Multi-channel',
    icon: '🔀',
    steps: 6,
    days: 21,
    steps_data: [
      { type: 'visit_profile', waitDays: 0, name: 'Visit profile' },
      { type: 'connection_request', waitDays: 1, message: 'Hi {{firstName}}, saw your work on LinkedIn — would love to connect!', name: 'Connect' },
      { type: 'wait_until_accepted', waitDays: 3, name: 'Wait for acceptance' },
      { type: 'chat_message', waitDays: 1, message: "Thanks for connecting, {{firstName}}! I'll also drop you a quick email.", name: 'LinkedIn message' },
      { type: 'email', waitDays: 1, subject: 'Following up, {{firstName}}', message: "Hi {{firstName}},\n\nJust connected on LinkedIn — wanted to reach out via email too.\n\n{{if aiOpener}}{{aiOpener}}\n\n{{end}}Would a quick call make sense?\n\nBest,\n{{name}}", name: 'Email follow-up' },
      { type: 'email', waitDays: 7, subject: 'Last note — {{firstName}}', message: "Hi {{firstName}},\n\nOne last try — if the timing's off, no worries. Just reply whenever it makes sense.\n\nBest,\n{{name}}", name: 'Final email' },
    ],
  },
]

const SAMPLE_LEADS = [
  {
    firstName: 'Sarah',
    lastName: 'Chen',
    email: 'sarah.chen@acme-cloud.example.com',
    company: 'Acme Cloud',
    linkedinUrl: 'https://linkedin.com/in/sarah-chen-example',
    headline: 'VP of Sales',
  },
  {
    firstName: 'Marcus',
    lastName: 'Rivera',
    email: 'marcus.rivera@northstar.example.com',
    company: 'Northstar Labs',
    linkedinUrl: 'https://linkedin.com/in/marcus-rivera-example',
    headline: 'Head of Growth',
  },
  {
    firstName: 'Priya',
    lastName: 'Patel',
    email: 'priya.patel@meridian.example.com',
    company: 'Meridian SaaS',
    linkedinUrl: 'https://linkedin.com/in/priya-patel-example',
    headline: 'Director of Revenue Operations',
  },
]

const TOTAL_STEPS = 4

interface AddedLeadPreview {
  firstName: string
  lastName?: string
  email?: string
  company?: string
}

// ─── RFC-4180 CSV parser ──────────────────────────────────────────────────────

function parseCSV(raw: string): string[][] {
  const input = raw.replace(/^\uFEFF/, '')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') {
        i++
      }
      row.push(field)
      field = ''
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row)
      }
      row = []
    } else {
      field += ch
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field)
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row)
    }
  }

  return rows
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_-]+/g, '')
}

// ─── Progress indicator ───────────────────────────────────────────────────────

function ProgressBar({ current }: { current: number }) {
  return (
    <div className="flex items-center gap-0 mb-2">
      {Array.from({ length: TOTAL_STEPS }).map((_, i) => {
        const step = i + 1
        const isCompleted = step < current
        const isCurrent = step === current
        return (
          <div key={step} className="flex items-center">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-all ${
                isCompleted
                  ? 'bg-blue-600 text-white'
                  : isCurrent
                  ? 'bg-blue-600 text-white ring-4 ring-blue-100 dark:ring-blue-900/60'
                  : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
              }`}
            >
              {isCompleted ? (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 12 12">
                  <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : (
                step
              )}
            </div>
            {i < TOTAL_STEPS - 1 && (
              <div
                className={`w-12 h-0.5 transition-colors ${
                  step < current ? 'bg-blue-600' : 'bg-gray-200 dark:bg-gray-700'
                }`}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

// ─── Step 1: Goals ────────────────────────────────────────────────────────────

function Step1Goals({
  initialGoals,
  onNext,
}: {
  initialGoals: string[]
  onNext: (goals: string[]) => void
}) {
  const [selected, setSelected] = useState<string[]>(initialGoals)

  function toggleGoal(id: string) {
    if (id === 'unknown') {
      setSelected((prev) => (prev.includes('unknown') ? [] : ['unknown']))
      return
    }
    setSelected((prev) =>
      prev.includes(id)
        ? prev.filter((g) => g !== id)
        : [...prev.filter((g) => g !== 'unknown'), id]
    )
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2 text-center">
        What are you looking to achieve with OutreachAI?
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 text-center mb-6">
        Pick one or more goals — we&apos;ll tailor your channels and templates.
      </p>

      <div className="space-y-3 mb-8">
        {GOALS.map((goal) => {
          const isSelected = selected.includes(goal.id)
          return (
            <button
              key={goal.id}
              type="button"
              onClick={() => toggleGoal(goal.id)}
              aria-pressed={isSelected}
              className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-xl border text-left transition-colors ${
                isSelected
                  ? 'border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/50 text-gray-900 dark:text-white'
                  : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700/70'
              }`}
            >
              <span className="text-xl flex-shrink-0">{goal.icon}</span>
              <span className="text-sm font-medium flex-1">{goal.label}</span>
              <div
                className={`flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                  isSelected
                    ? 'border-blue-500 bg-blue-500'
                    : 'border-gray-300 dark:border-gray-600'
                }`}
              >
                {isSelected && (
                  <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 12 12">
                    <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {selected.length === 0
            ? 'Select at least one goal or continue with defaults'
            : `${selected.length} goal${selected.length !== 1 ? 's' : ''} selected`}
        </span>
        <button
          type="button"
          onClick={() => onNext(selected)}
          className="bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition-colors"
        >
          Continue
        </button>
      </div>
    </div>
  )
}

// ─── Step 2: Connect Email, LinkedIn & AI Key ─────────────────────────────────

function Step2Connect({
  goals,
  emailConnected,
  aiKeyConfigured,
  onEmailConnected,
  onAiKeySaved,
  onBack,
  onNext,
}: {
  goals: string[]
  emailConnected: boolean
  aiKeyConfigured: boolean
  onEmailConnected: () => void
  onAiKeySaved: () => void
  onBack: () => void
  onNext: () => void
}) {
  const { toast } = useToast()

  const wantsEmail =
    goals.includes('email_campaigns') ||
    goals.includes('multi_channel') ||
    goals.length === 0 ||
    goals.includes('unknown')
  const wantsLinkedin =
    goals.includes('linkedin_outreach') || goals.includes('multi_channel')
  const isLinkedinOnly =
    goals.includes('linkedin_outreach') &&
    !goals.includes('email_campaigns') &&
    !goals.includes('multi_channel')
  const isAiOnly =
    goals.includes('enrich_leads') &&
    !goals.includes('email_campaigns') &&
    !goals.includes('multi_channel') &&
    !goals.includes('linkedin_outreach')

  const [activeTab, setActiveTab] = useState<'email' | 'ai'>(isAiOnly ? 'ai' : 'email')

  // Email SMTP state
  const [selectedPreset, setSelectedPreset] = useState<SmtpPreset['id']>('gmail')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com')
  const [smtpPort, setSmtpPort] = useState('587')
  const [smtpUser, setSmtpUser] = useState('')
  const [smtpUserEdited, setSmtpUserEdited] = useState(false)
  const [smtpPass, setSmtpPass] = useState('')
  const [emailLoading, setEmailLoading] = useState(false)
  const [emailError, setEmailError] = useState<string | null>(null)

  // AI BYOK state
  const [aiProvider, setAiProvider] = useState<AiProviderId>('anthropic')
  const [aiApiKey, setAiApiKey] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)

  function applyPreset(preset: SmtpPreset) {
    setSelectedPreset(preset.id)
    setSmtpHost(preset.host)
    setSmtpPort(preset.port)
    setEmailError(null)
  }

  function handleEmailChange(val: string) {
    setEmail(val)
    if (!smtpUserEdited) {
      setSmtpUser(val)
    }
  }

  async function handleConnectEmail(e: React.FormEvent) {
    e.preventDefault()
    setEmailError(null)
    setEmailLoading(true)
    try {
      const res = await fetch('/api/email-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'smtp',
          name: name.trim() || email.trim(),
          email: email.trim(),
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpUser: smtpUser.trim(),
          smtpPass,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setEmailError(data.error ?? 'Failed to connect email')
        setEmailLoading(false)
        return
      }
      onEmailConnected()
      toast({
        title: 'Email account connected',
        description: `${email.trim()} is ready to send campaigns.`,
        variant: 'success',
      })
      setEmailLoading(false)
    } catch {
      setEmailError('Network error — please try again')
      setEmailLoading(false)
    }
  }

  async function handleSaveAiKey(e: React.FormEvent) {
    e.preventDefault()
    if (!aiApiKey.trim()) return
    setAiError(null)
    setAiLoading(true)
    try {
      const res = await fetch('/api/settings/ai-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: aiProvider, apiKey: aiApiKey.trim() }),
      })
      const data = await res.json()
      if (!res.ok) {
        setAiError(data.error ?? 'Failed to save AI key')
        setAiLoading(false)
        return
      }
      setAiApiKey('')
      onAiKeySaved()
      toast({
        title: 'AI provider key saved',
        description: 'AI openers, enrichment, and reply suggestions are now unlocked.',
        variant: 'success',
      })
      setAiLoading(false)
    } catch {
      setAiError('Network error — please try again')
      setAiLoading(false)
    }
  }

  const activePresetObj = SMTP_PRESETS.find((p) => p.id === selectedPreset) ?? SMTP_PRESETS[0]
  const activeAiObj = AI_PROVIDERS.find((p) => p.id === aiProvider) ?? AI_PROVIDERS[0]
  const anythingConnected = emailConnected || aiKeyConfigured

  const linkedInQuickConnectCard = (
    <div
      className={`rounded-xl border p-4 ${
        isLinkedinOnly
          ? 'border-blue-300 dark:border-blue-700 bg-blue-50/70 dark:bg-blue-950/40 mb-5'
          : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 mt-4'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-blue-600 text-white flex items-center justify-center">
          <Puzzle className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
              Connect LinkedIn Chrome Extension
            </h3>
            {isLinkedinOnly && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/70 text-blue-700 dark:text-blue-300">
                Recommended for your goal
              </span>
            )}
          </div>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 leading-relaxed">
            Automate profile visits, connection requests, and LinkedIn follow-ups safely from your browser session.
          </p>
          <div className="mt-2.5 flex items-center gap-3">
            <Link
              href="/download-extension"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              Install Chrome Extension
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
            <span className="text-[11px] text-gray-400 dark:text-gray-500">Opens in a new tab</span>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2 text-center">
        {isLinkedinOnly
          ? 'Connect LinkedIn & optional tools'
          : 'Connect your email & AI key'}
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 text-center mb-5">
        {isLinkedinOnly
          ? 'Install the LinkedIn extension, and optionally connect SMTP or an AI key.'
          : 'Set up your sending inbox and optionally add an AI key (BYOK) for smart personalisation.'}
      </p>

      {/* LinkedIn-only goal puts Extension card front and center */}
      {isLinkedinOnly && linkedInQuickConnectCard}

      {/* Tabs: Email (SMTP) | AI Provider Key (BYOK) */}
      <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-gray-100 dark:bg-gray-800 mb-5">
        <button
          type="button"
          onClick={() => setActiveTab('email')}
          className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            activeTab === 'email'
              ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
          }`}
        >
          <Mail className="w-4 h-4" />
          <span>Email (SMTP)</span>
          {emailConnected && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ai')}
          className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
            activeTab === 'ai'
              ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-white shadow-sm'
              : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
          }`}
        >
          <KeyRound className="w-4 h-4" />
          <span>AI Key (BYOK)</span>
          {aiKeyConfigured && <CheckCircle2 className="w-4 h-4 text-emerald-500" />}
        </button>
      </div>

      {/* Tab 1: Email SMTP */}
      {activeTab === 'email' && (
        <div>
          {emailConnected ? (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-5 text-center mb-4">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto mb-2" />
              <p className="font-semibold text-gray-900 dark:text-white text-sm">
                Email account connected!
              </p>
              <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                {aiKeyConfigured
                  ? 'Both your email and AI key are ready.'
                  : 'Want AI openers & reply suggestions? Add an optional AI key on the next tab, or continue.'}
              </p>
              {!aiKeyConfigured && (
                <button
                  type="button"
                  onClick={() => setActiveTab('ai')}
                  className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Add an AI Provider Key (optional) →
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleConnectEmail} className="space-y-4">
              {/* 1-click SMTP Provider Presets */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                    Choose your email provider
                  </label>
                  {wantsEmail && !isLinkedinOnly && (
                    <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                      1-click SMTP setup
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {SMTP_PRESETS.map((preset) => {
                    const isActive = selectedPreset === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset)}
                        className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                          isActive
                            ? 'border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                        }`}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 leading-relaxed">
                  {activePresetObj.hint}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Display name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Jane from Acme"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Email address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => handleEmailChange(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    SMTP host
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Port
                  </label>
                  <input
                    type="number"
                    required
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(e.target.value)}
                    placeholder="587"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    SMTP username
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpUser}
                    onChange={(e) => {
                      setSmtpUserEdited(true)
                      setSmtpUser(e.target.value)
                    }}
                    placeholder="you@example.com"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    App / SMTP password
                  </label>
                  <input
                    type="password"
                    required
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder="App password or SMTP password"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                  />
                </div>
              </div>

              {emailError && (
                <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm px-4 py-3 rounded-lg">
                  {emailError}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={emailLoading}
                  className="flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors"
                >
                  {emailLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {emailLoading ? 'Connecting…' : 'Connect email'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Tab 2: AI Provider Key (BYOK) */}
      {activeTab === 'ai' && (
        <form onSubmit={handleSaveAiKey} className="space-y-4">
          <div className="rounded-xl border border-indigo-100 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/30 p-3.5 text-xs text-indigo-800 dark:text-indigo-200 leading-relaxed">
            Bring Your Own Key (BYOK) — encrypted at rest. Unlocks AI personalised openers, lead enrichment, and inbox reply suggestions right away.
          </div>

          {aiKeyConfigured && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span>AI provider key configured! You can add another provider below or continue.</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1.5">
              AI provider
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {AI_PROVIDERS.map((prov) => {
                const isActive = aiProvider === prov.id
                return (
                  <button
                    key={prov.id}
                    type="button"
                    onClick={() => {
                      setAiProvider(prov.id)
                      setAiError(null)
                    }}
                    className={`px-3 py-2.5 rounded-lg border text-left transition-colors ${
                      isActive
                        ? 'border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                        : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <div className="text-xs font-semibold">{prov.label}</div>
                    {prov.badge && (
                      <div className="text-[10px] font-medium text-blue-600 dark:text-blue-400 mt-0.5">
                        {prov.badge}
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
                {activeAiObj.label} API key
              </label>
              <a
                href={activeAiObj.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Get API key
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <input
              type="password"
              required
              value={aiApiKey}
              onChange={(e) => setAiApiKey(e.target.value)}
              placeholder={activeAiObj.placeholder}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
            />
          </div>

          {aiError && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm px-4 py-3 rounded-lg">
              {aiError}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={aiLoading || !aiApiKey.trim()}
              className="flex items-center gap-2 bg-gray-900 dark:bg-blue-600 hover:bg-gray-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors"
            >
              {aiLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              {aiLoading ? 'Saving…' : 'Save AI key'}
            </button>
          </div>
        </form>
      )}

      {/* Multi-channel users also get the LinkedIn quick-connect card alongside SMTP */}
      {wantsLinkedin && !isLinkedinOnly && linkedInQuickConnectCard}

      {/* Footer navigation */}
      <div className="flex items-center justify-between pt-5 mt-5 border-t border-gray-100 dark:border-gray-800">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          type="button"
          onClick={onNext}
          className={
            anythingConnected
              ? 'bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition-colors'
              : 'text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors'
          }
        >
          {anythingConnected ? 'Continue →' : 'Skip for now →'}
        </button>
      </div>
    </div>
  )
}

// ─── Step 3: Sequence template ────────────────────────────────────────────────

function Step3Template({
  goals,
  createdSequenceId,
  createdSequenceName,
  onCreated,
  onBack,
  onSkip,
}: {
  goals: string[]
  createdSequenceId: string | null
  createdSequenceName: string | null
  onCreated: (sequenceId: string, sequenceName: string) => void
  onBack: () => void
  onSkip: () => void
}) {
  const { toast } = useToast()
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const recommendedId =
    goals.includes('linkedin_outreach') &&
    !goals.includes('email_campaigns') &&
    !goals.includes('multi_channel')
      ? 'linkedin_cold'
      : goals.includes('email_campaigns') &&
        !goals.includes('linkedin_outreach') &&
        !goals.includes('multi_channel')
      ? 'email_outreach'
      : 'multi_channel'

  async function handleSelect(templateId: string) {
    setSelected(templateId)
    setError(null)
    setLoading(true)
    const template = SEQUENCE_TEMPLATES.find((t) => t.id === templateId)
    if (!template) {
      setLoading(false)
      return
    }
    try {
      const res = await fetch('/api/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: template.name, steps: template.steps_data }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Failed to create sequence')
        setSelected(null)
        setLoading(false)
        return
      }
      toast({
        title: `Sequence "${template.name}" created`,
        variant: 'success',
      })
      setLoading(false)
      onCreated(data.id, data.name ?? template.name)
    } catch {
      setError('Network error — please try again')
      setSelected(null)
      setLoading(false)
    }
  }

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2 text-center">
        Choose a starting sequence template
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 text-center mb-6">
        Pick one to get started — we&apos;ll link it straight to your first draft campaign.
      </p>

      {createdSequenceId && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 mb-5">
          <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>
              Created <strong>{createdSequenceName ?? 'sequence'}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={onSkip}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline whitespace-nowrap"
          >
            Keep &amp; continue →
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        {SEQUENCE_TEMPLATES.map((tpl) => {
          const isRecommended = tpl.id === recommendedId
          const isCurrent = selected === tpl.id
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleSelect(tpl.id)}
              disabled={loading}
              className={`relative p-5 rounded-xl border-2 text-left transition-all hover:shadow-md disabled:opacity-60 ${
                isCurrent
                  ? 'border-blue-500 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/50'
                  : isRecommended
                  ? 'border-blue-300 dark:border-blue-700 bg-white dark:bg-gray-800 hover:border-blue-500'
                  : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-blue-300 dark:hover:border-blue-600'
              }`}
            >
              {isCurrent && loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-white/70 dark:bg-gray-900/70 rounded-xl">
                  <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
                </div>
              )}
              {isRecommended && (
                <span className="inline-block text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/70 px-2 py-0.5 rounded-full mb-2">
                  Recommended
                </span>
              )}
              <div className="text-2xl mb-2.5">{tpl.icon}</div>
              <div className="font-semibold text-gray-900 dark:text-white text-sm mb-1">
                {tpl.name}
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {tpl.steps} steps · {tpl.days} days
              </div>
            </button>
          )
        })}
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm px-4 py-3 rounded-lg mb-4">
          {error}
        </div>
      )}

      <div className="flex items-center justify-between pt-4 border-t border-gray-100 dark:border-gray-800">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="text-sm font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
        >
          {createdSequenceId ? 'Continue →' : "Skip — I'll create my own →"}
        </button>
      </div>
    </div>
  )
}

// ─── Step 4: Add prospects → Lead List → Draft Campaign ──────────────────────

function Step4Leads({
  createdSequenceId,
  createdSequenceName,
  leadListId,
  leadListName,
  addedLeads,
  samplesLoaded,
  finishingAction,
  onLeadListCreated,
  onLeadsAdded,
  onSamplesLoaded,
  onBack,
  onOpenCampaign,
  onGoToDashboard,
}: {
  createdSequenceId: string | null
  createdSequenceName: string | null
  leadListId: string | null
  leadListName: string
  addedLeads: AddedLeadPreview[]
  samplesLoaded: boolean
  finishingAction: 'campaign' | 'dashboard' | null
  onLeadListCreated: (id: string, name: string) => void
  onLeadsAdded: (leads: AddedLeadPreview[]) => void
  onSamplesLoaded: () => void
  onBack: () => void
  onOpenCampaign: () => void
  onGoToDashboard: () => void
}) {
  const { toast } = useToast()
  const [firstName, setFirstName] = useState('')
  const [email, setEmail] = useState('')
  const [company, setCompany] = useState('')
  const [loading, setLoading] = useState(false)
  const [importLoading, setImportLoading] = useState(false)
  const [sampleLoading, setSampleLoading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const leadListIdRef = useRef<string | null>(leadListId)

  useEffect(() => {
    leadListIdRef.current = leadListId
  }, [leadListId])

  async function ensureLeadList(): Promise<string> {
    if (leadListIdRef.current) return leadListIdRef.current
    const res = await fetch('/api/lead-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: leadListName }),
    })
    const data = await res.json()
    if (!res.ok || !data.id) {
      throw new Error(data.error ?? 'Failed to create lead list')
    }
    leadListIdRef.current = data.id
    onLeadListCreated(data.id, data.name ?? leadListName)
    return data.id
  }

  async function handleAddLead(e: React.FormEvent) {
    e.preventDefault()
    if (!firstName.trim() && !email.trim()) return
    setLoading(true)
    setError(null)
    try {
      const listId = await ensureLeadList()
      const derivedFirstName =
        firstName.trim() || (email.includes('@') ? email.trim().split('@')[0] : email.trim())
      const res = await fetch(`/api/lead-lists/${listId}/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: derivedFirstName,
          email: email.trim() || undefined,
          company: company.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Failed to add lead')
      } else {
        onLeadsAdded([
          {
            firstName: derivedFirstName,
            email: email.trim() || undefined,
            company: company.trim() || undefined,
          },
        ])
        toast({ title: `Added ${derivedFirstName} to ${leadListName}`, variant: 'success' })
        setFirstName('')
        setEmail('')
        setCompany('')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    }
    setLoading(false)
  }

  async function processCSVFile(file: File) {
    setImportLoading(true)
    setError(null)
    try {
      const text = await file.text()
      const rows = parseCSV(text)
      if (rows.length < 2) {
        setError('CSV appears empty — include a header row and at least one lead.')
        setImportLoading(false)
        return
      }

      const headers = rows[0].map(normalizeHeader)
      const getCol = (row: string[], candidates: string[]) => {
        for (const c of candidates) {
          const idx = headers.indexOf(c)
          if (idx >= 0 && row[idx] !== undefined) {
            return row[idx].trim()
          }
        }
        return ''
      }

      const parsedLeads: {
        firstName: string
        lastName?: string
        email?: string
        company?: string
        linkedinUrl?: string
        headline?: string
      }[] = []

      for (const row of rows.slice(1)) {
        let fName = getCol(row, ['firstname', 'fname', 'givenname'])
        let lName = getCol(row, ['lastname', 'lname', 'surname', 'familyname'])
        const fullName = getCol(row, ['name', 'fullname', 'contactname'])
        const emailVal = getCol(row, ['email', 'emailaddress', 'workemail'])
        const companyVal = getCol(row, ['company', 'companyname', 'organization', 'org'])
        const linkedinUrl = getCol(row, ['linkedinurl', 'linkedin', 'linkedinprofile'])
        const headline = getCol(row, ['headline', 'title', 'jobtitle', 'role'])

        if (!fName && fullName) {
          const parts = fullName.split(/\s+/)
          fName = parts[0] ?? ''
          if (!lName && parts.length > 1) {
            lName = parts.slice(1).join(' ')
          }
        }
        if (!fName && emailVal) {
          fName = emailVal.split('@')[0] ?? emailVal
        }
        if (!fName && !emailVal) continue

        parsedLeads.push({
          firstName: fName,
          ...(lName ? { lastName: lName } : {}),
          ...(emailVal ? { email: emailVal } : {}),
          ...(companyVal ? { company: companyVal } : {}),
          ...(linkedinUrl ? { linkedinUrl } : {}),
          ...(headline ? { headline } : {}),
        })
      }

      if (parsedLeads.length === 0) {
        setError('No valid lead rows found. Make sure your CSV has firstName/name or email columns.')
        setImportLoading(false)
        return
      }

      const listId = await ensureLeadList()
      const res = await fetch(`/api/lead-lists/${listId}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsedLeads),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Failed to import leads')
        setImportLoading(false)
        return
      }

      const importedCount = typeof data.imported === 'number' ? data.imported : parsedLeads.length
      onLeadsAdded(
        parsedLeads.slice(0, importedCount).map((l) => ({
          firstName: l.firstName,
          lastName: l.lastName,
          email: l.email,
          company: l.company,
        }))
      )
      toast({
        title: `Imported ${importedCount} lead${importedCount !== 1 ? 's' : ''}`,
        description: `Saved to "${leadListName}".`,
        variant: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse CSV')
    }
    setImportLoading(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  async function handleCSV(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await processCSVFile(file)
  }

  async function handleLoadSampleLeads() {
    if (samplesLoaded || sampleLoading) return
    setSampleLoading(true)
    setError(null)
    try {
      const listId = await ensureLeadList()
      const res = await fetch(`/api/lead-lists/${listId}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(SAMPLE_LEADS),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? 'Failed to load sample leads')
        setSampleLoading(false)
        return
      }
      onSamplesLoaded()
      onLeadsAdded(
        SAMPLE_LEADS.map((l) => ({
          firstName: l.firstName,
          lastName: l.lastName,
          email: l.email,
          company: l.company,
        }))
      )
      toast({
        title: '3 sample leads loaded',
        description: `Added to "${leadListName}" so you can preview your campaign immediately.`,
        variant: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    }
    setSampleLoading(false)
  }

  const hasCampaignAssets = Boolean(createdSequenceId || leadListId)
  const isFinishing = finishingAction !== null

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2 text-center">
        Add your first prospects
      </h1>
      <p className="text-sm text-gray-500 dark:text-gray-400 text-center mb-5">
        Import a CSV, load sample leads, or add someone manually — we&apos;ll save them to a Lead List ready for your first campaign.
      </p>

      {/* 1-click Sample Leads CTA */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 px-4 py-3 mb-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
            No CSV handy right now?
          </p>
          <p className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80">
            Try the full campaign preview with 3 realistic sample prospects.
          </p>
        </div>
        <button
          type="button"
          onClick={handleLoadSampleLeads}
          disabled={sampleLoading || samplesLoaded}
          className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white transition-colors"
        >
          {sampleLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : samplesLoaded ? (
            <CheckCircle2 className="w-3.5 h-3.5" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          {samplesLoaded ? 'Sample leads loaded' : 'Load 3 sample leads'}
        </button>
      </div>

      {/* CSV import with drag & drop */}
      <div
        className={`border-2 border-dashed rounded-xl p-5 text-center mb-5 transition-colors cursor-pointer ${
          dragging
            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
            : 'border-gray-300 dark:border-gray-700 hover:border-blue-400 dark:hover:border-blue-500'
        }`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const dropped = e.dataTransfer.files?.[0]
          if (dropped) void processCSVFile(dropped)
        }}
      >
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={handleCSV} />
        <Upload className="w-7 h-7 text-gray-400 dark:text-gray-500 mx-auto mb-1.5" />
        {importLoading ? (
          <div className="flex items-center justify-center gap-2 text-sm text-blue-600 dark:text-blue-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            Importing leads…
          </div>
        ) : (
          <>
            <p className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-0.5">
              Import CSV
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Click to choose file or drag &amp; drop (handles quoted commas &amp; Excel UTF-8)
            </p>
            <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-1">
              Columns: firstName, lastName, email, company, linkedinUrl
            </p>
          </>
        )}
      </div>

      <div className="flex items-center gap-3 mb-4">
        <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
        <span className="text-xs text-gray-400 dark:text-gray-500">or add manually</span>
        <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
      </div>

      <form onSubmit={handleAddLead} className="space-y-3 mb-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              First name
            </label>
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="Jane"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="jane@acme.com"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              Company
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Acme Inc"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={loading || (!firstName.trim() && !email.trim())}
          className="flex items-center gap-2 bg-gray-800 dark:bg-gray-700 hover:bg-gray-900 dark:hover:bg-gray-600 disabled:opacity-40 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
        >
          {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          Add lead
        </button>
      </form>

      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm px-4 py-3 rounded-lg mb-4">
          {error}
        </div>
      )}

      {addedLeads.length > 0 && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl px-4 py-3 mb-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>
              {addedLeads.length} lead{addedLeads.length !== 1 ? 's' : ''} saved to &ldquo;{leadListName}&rdquo;
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {addedLeads.slice(-4).map((l, idx) => (
              <span
                key={`${l.firstName}-${l.email ?? idx}-${idx}`}
                className="inline-flex items-center text-[11px] bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border border-emerald-200 dark:border-emerald-800/70 rounded-full px-2.5 py-0.5"
              >
                {l.firstName}
                {l.lastName ? ` ${l.lastName}` : ''}
                {l.company ? ` · ${l.company}` : ''}
              </span>
            ))}
            {addedLeads.length > 4 && (
              <span className="text-[11px] text-emerald-700 dark:text-emerald-400 self-center pl-1">
                +{addedLeads.length - 4} more
              </span>
            )}
          </div>
        </div>
      )}

      {/* Ready summary when sequence or lead list exists */}
      {hasCampaignAssets && (
        <div className="rounded-lg bg-gray-50 dark:bg-gray-800/70 border border-gray-200 dark:border-gray-700 px-3.5 py-2.5 mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
          <span className="font-semibold text-gray-800 dark:text-gray-100">Ready to launch:</span>
          {createdSequenceId && (
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Sequence: {createdSequenceName ?? 'Selected'}
            </span>
          )}
          {leadListId && (
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              List: {leadListName} ({addedLeads.length})
            </span>
          )}
        </div>
      )}

      {/* Footer CTAs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-gray-100 dark:border-gray-800">
        <button
          type="button"
          onClick={onBack}
          disabled={isFinishing}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors self-start sm:self-auto"
        >
          <ArrowLeft className="w-4 h-4" />
          Back
        </button>

        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {hasCampaignAssets ? (
            <>
              <button
                type="button"
                onClick={onGoToDashboard}
                disabled={isFinishing}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-gray-300 dark:border-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-60 transition-colors"
              >
                {finishingAction === 'dashboard' && <Loader2 className="w-4 h-4 animate-spin" />}
                Go to dashboard
              </button>
              <button
                type="button"
                onClick={onOpenCampaign}
                disabled={isFinishing}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-5 py-2.5 rounded-lg transition-colors"
              >
                {finishingAction === 'campaign' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Rocket className="w-4 h-4" />
                )}
                Open my first campaign →
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onGoToDashboard}
              disabled={isFinishing}
              className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition-colors"
            >
              {finishingAction === 'dashboard' && <Loader2 className="w-4 h-4 animate-spin" />}
              Go to dashboard →
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Main page ─────────────────────────────────────────────────────────────────

export default function OnboardingPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const { toast } = useToast()

  const [step, setStep] = useState(1)
  const [goals, setGoals] = useState<string[]>(['multi_channel'])
  const [emailConnected, setEmailConnected] = useState(false)
  const [aiKeyConfigured, setAiKeyConfigured] = useState(false)
  const [createdSequenceId, setCreatedSequenceId] = useState<string | null>(null)
  const [createdSequenceName, setCreatedSequenceName] = useState<string | null>(null)
  const [leadListId, setLeadListId] = useState<string | null>(null)
  const [leadListName, setLeadListName] = useState('My First Lead List')
  const [addedLeads, setAddedLeads] = useState<AddedLeadPreview[]>([])
  const [samplesLoaded, setSamplesLoaded] = useState(false)
  const [finishingAction, setFinishingAction] = useState<'campaign' | 'dashboard' | null>(null)

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  // Check if the user already configured an AI key or email account
  useEffect(() => {
    if (status !== 'authenticated') return
    fetch('/api/settings/ai-keys')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configured && (data.configured.anthropic || data.configured.openai || data.configured.gemini)) {
          setAiKeyConfigured(true)
        }
      })
      .catch(() => {})
  }, [status])

  function handleGoals(selectedGoals: string[]) {
    setGoals(selectedGoals)
    if (typeof window !== 'undefined') {
      localStorage.setItem('onboardingGoals', JSON.stringify(selectedGoals))
    }
    setStep(2)
  }

  async function markOnboardingComplete() {
    try {
      await fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ step: 5 }),
      })
    } catch {
      // Non-blocking: still allow navigation
    }
  }

  async function handleGoToDashboard() {
    setFinishingAction('dashboard')
    await markOnboardingComplete()
    router.push('/dashboard')
  }

  async function handleOpenFirstCampaign() {
    setFinishingAction('campaign')
    await markOnboardingComplete()
    try {
      const campaignName = createdSequenceName
        ? `${createdSequenceName} Campaign`
        : 'My First Campaign'
      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: campaignName,
          ...(createdSequenceId ? { sequenceId: createdSequenceId } : {}),
          ...(leadListId ? { leadListId } : {}),
        }),
      })
      const data = await res.json()
      if (res.ok && data?.id) {
        toast({
          title: 'Draft campaign created',
          description: 'Review your steps and leads before launching.',
          variant: 'success',
        })
        router.push(`/campaigns/${data.id}`)
        return
      }
    } catch {
      // Fall back to /campaigns/new
    }
    router.push('/campaigns/new')
  }

  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[#a8c4f0] via-[#b8b0e8] to-[#9db8e8] dark:from-gray-950 dark:via-slate-900 dark:to-indigo-950">
        <div className="text-sm text-gray-700 dark:text-gray-300">Loading…</div>
      </div>
    )
  }

  if (!session) return null

  const stepTitles = ['Your goals', 'Connect channels & AI', 'First sequence', 'Add prospects']

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-8 bg-gradient-to-br from-[#a8c4f0] via-[#b8b0e8] to-[#9db8e8] dark:from-gray-950 dark:via-slate-900 dark:to-indigo-950">
      <div className="w-full max-w-xl">
        {/* Logo */}
        <div className="flex flex-col items-center gap-2 mb-6">
          <div className="flex items-center gap-2">
            <div className="flex items-center justify-center w-9 h-9 bg-blue-600 rounded-xl shadow-sm">
              <Zap className="w-5 h-5 text-white" />
            </div>
            <span className="text-xl font-bold text-gray-900 dark:text-white tracking-tight">
              OutreachAI
            </span>
          </div>
          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
            Step {step} of {TOTAL_STEPS} — {stepTitles[step - 1]}
          </span>
        </div>

        <div className="bg-white dark:bg-gray-900 border border-white/60 dark:border-gray-800 rounded-2xl shadow-lg p-5 md:p-8">
          {/* Progress */}
          <div className="flex justify-center mb-6">
            <ProgressBar current={step} />
          </div>

          {step === 1 && <Step1Goals initialGoals={goals} onNext={handleGoals} />}

          {step === 2 && (
            <Step2Connect
              goals={goals}
              emailConnected={emailConnected}
              aiKeyConfigured={aiKeyConfigured}
              onEmailConnected={() => setEmailConnected(true)}
              onAiKeySaved={() => setAiKeyConfigured(true)}
              onBack={() => setStep(1)}
              onNext={() => setStep(3)}
            />
          )}

          {step === 3 && (
            <Step3Template
              goals={goals}
              createdSequenceId={createdSequenceId}
              createdSequenceName={createdSequenceName}
              onCreated={(id, seqName) => {
                setCreatedSequenceId(id)
                setCreatedSequenceName(seqName)
                setStep(4)
              }}
              onBack={() => setStep(2)}
              onSkip={() => setStep(4)}
            />
          )}

          {step === 4 && (
            <Step4Leads
              createdSequenceId={createdSequenceId}
              createdSequenceName={createdSequenceName}
              leadListId={leadListId}
              leadListName={leadListName}
              addedLeads={addedLeads}
              samplesLoaded={samplesLoaded}
              finishingAction={finishingAction}
              onLeadListCreated={(id, listName) => {
                setLeadListId(id)
                setLeadListName(listName)
              }}
              onLeadsAdded={(newLeads) => setAddedLeads((prev) => [...prev, ...newLeads])}
              onSamplesLoaded={() => setSamplesLoaded(true)}
              onBack={() => setStep(3)}
              onOpenCampaign={handleOpenFirstCampaign}
              onGoToDashboard={handleGoToDashboard}
            />
          )}
        </div>
      </div>
    </div>
  )
}
