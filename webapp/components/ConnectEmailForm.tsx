'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  Zap,
} from 'lucide-react'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'

/** Mirrors MailPreset in lib/mailSettings.ts (only the fields the form shows). */
interface DetectedProvider {
  label: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  passwordLabel: string
  appPasswordUrl?: string
  hint: string
}

export interface ConnectedEmailAccount {
  id: string
  provider: string
  name: string
  email: string
  smtpHost: string | null
  smtpPort: number | null
  smtpUser: string | null
  imapHost: string | null
  isDefault: boolean
  dailyLimit?: number
  signature?: string | null
  warmupActive?: boolean
}

interface Props {
  onConnected: (account: ConnectedEmailAccount, warning: string | null) => void
  onCancel?: () => void
  className?: string
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMPTY_ADVANCED = { name: '', smtpHost: '', smtpPort: '', imapHost: '', imapPort: '', smtpUser: '' }

/**
 * Beginner-friendly Email Connect:
 * 1. Default mode ("Connect via Link / 1-Click") connects any Gmail, Outlook, or company email
 *    via a 1-click verification link / 6-digit code (or instant 1-click if matching logged-in email)
 *    with ZERO App Password setup.
 * 2. Secondary tab ("App Password / Custom SMTP") preserves direct SMTP + IMAP credentials.
 */
export function ConnectEmailForm({ onConnected, onCancel, className }: Props) {
  const { data: session } = useSession()
  const sessionEmail = session?.user?.email?.trim().toLowerCase() ?? ''
  const sessionName = session?.user?.name?.trim() ?? ''

  const [mode, setMode] = useState<'magic' | 'smtp'>('magic')
  const [email, setEmail] = useState('')
  const [senderName, setSenderName] = useState('')

  // Magic Link / 6-digit OTP state
  const [challengeToken, setChallengeToken] = useState<string | null>(null)
  const [challengeEmail, setChallengeEmail] = useState<string>('')
  const [code, setCode] = useState('')
  const [sendingLink, setSendingLink] = useState(false)

  // Direct SMTP / App Password state
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [detected, setDetected] = useState<{ email: string; provider: DetectedProvider | null } | null>(null)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [advanced, setAdvanced] = useState(EMPTY_ADVANCED)

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Pre-fill user's logged-in email & name once when session hydrates
  useEffect(() => {
    if (sessionEmail && !email) setEmail(sessionEmail)
    if (sessionName && !senderName) setSenderName(sessionName)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionEmail, sessionName])

  const trimmedEmail = email.trim().toLowerCase()
  const emailValid = EMAIL_RE.test(trimmedEmail)
  const isSameAsSessionEmail = Boolean(sessionEmail && trimmedEmail === sessionEmail)

  const detectedForEmail = detected?.email === trimmedEmail ? detected : null
  const provider = detectedForEmail?.provider ?? null
  const detecting = mode === 'smtp' && emailValid && !detectedForEmail
  const unknownProvider = mode === 'smtp' && Boolean(detectedForEmail && !detectedForEmail.provider)

  // Detect SMTP provider only when user switches to SMTP mode
  useEffect(() => {
    if (mode !== 'smtp' || !emailValid) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/email-accounts/detect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: trimmedEmail }),
          signal: controller.signal,
        })
        const data = res.ok ? await res.json() : { preset: null }
        setDetected({ email: trimmedEmail, provider: data.preset ?? null })
        if (!data.preset) setShowAdvanced(true)
      } catch {
        if (!controller.signal.aborted) setDetected({ email: trimmedEmail, provider: null })
      }
    }, 450)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [mode, trimmedEmail, emailValid])

  // Auto-poll /api/email-accounts while waiting for user to click the magic link in their inbox!
  useEffect(() => {
    if (!challengeToken || !challengeEmail) return
    const interval = setInterval(async () => {
      try {
        const res = await fetch('/api/email-accounts')
        if (!res.ok) return
        const data = await res.json()
        const accounts: ConnectedEmailAccount[] = Array.isArray(data) ? data : (data.accounts ?? [])
        const found = accounts.find((a) => a.email.trim().toLowerCase() === challengeEmail)
        if (found) {
          clearInterval(interval)
          setChallengeToken(null)
          setCode('')
          onConnected(found, null)
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2500)
    return () => clearInterval(interval)
  }, [challengeToken, challengeEmail, onConnected])

  const setAdv = (key: keyof typeof EMPTY_ADVANCED) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAdvanced((a) => ({ ...a, [key]: e.target.value }))

  async function handleInstantSessionConnect() {
    if (!emailValid || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/email-accounts/magic-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'instant_session_connect',
          email: trimmedEmail,
          name: senderName,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Could not connect email. Try sending a verification link instead.')
        return
      }
      onConnected(data.account, null)
    } catch {
      setError('Network error connecting email. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSendMagicLink(e?: React.FormEvent) {
    if (e) e.preventDefault()
    if (!emailValid || sendingLink) return
    setSendingLink(true)
    setError(null)
    try {
      const returnTo =
        typeof window !== 'undefined' ? `${window.location.pathname}${window.location.hash}` : '/onboarding'
      const res = await fetch('/api/email-accounts/magic-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_link',
          email: trimmedEmail,
          name: senderName,
          returnTo,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Could not send verification link.')
        return
      }
      setChallengeToken(data.challengeToken)
      setChallengeEmail(trimmedEmail)
      setCode('')
    } catch {
      setError('Network error sending verification link.')
    } finally {
      setSendingLink(false)
    }
  }

  async function handleVerifyMagicCode(e: React.FormEvent) {
    e.preventDefault()
    if (!challengeToken || code.trim().length < 6 || saving) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/email-accounts/magic-connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify_code',
          challengeToken,
          code: code.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Incorrect or expired verification code.')
        return
      }
      setChallengeToken(null)
      setCode('')
      onConnected(data.account, null)
    } catch {
      setError('Network error verifying code.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSmtpSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!emailValid || !password.trim() || saving) return
    setSaving(true)
    setError(null)
    try {
      const extra = Object.fromEntries(Object.entries(advanced).filter(([, v]) => v.trim() !== ''))
      const res = await fetch('/api/email-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'smtp', email: trimmedEmail, smtpPass: password, ...extra }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error ?? 'Could not connect this mailbox. Please try again.')
        if (data.needsAdvanced) setShowAdvanced(true)
        return
      }
      setEmail('')
      setPassword('')
      setAdvanced(EMPTY_ADVANCED)
      setShowAdvanced(false)
      onConnected(data.account, data.warning ?? null)
    } catch {
      setError('Network error. Check your connection and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className={cn(
        'border border-emerald-200 dark:border-emerald-900 rounded-xl bg-emerald-50/60 dark:bg-gray-800 p-4 space-y-3.5',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">Connect your email</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            {mode === 'magic'
              ? 'Connect any Gmail, Outlook, or work email in one click — no App Password or server settings required!'
              : 'Advanced: connect directly via Gmail App Password or custom SMTP / IMAP server.'}
          </p>
        </div>
      </div>

      {/* Clean Mode Switcher Pills */}
      <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-white/80 dark:bg-gray-900/70 p-1 border border-emerald-200/80 dark:border-gray-700">
        <button
          type="button"
          onClick={() => {
            setMode('magic')
            setError(null)
          }}
          className={cn(
            'flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-semibold transition-colors',
            mode === 'magic'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800',
          )}
        >
          <Link2 className="w-3.5 h-3.5" />
          1-Click / Email Link (Easy)
        </button>
        <button
          type="button"
          onClick={() => {
            setMode('smtp')
            setError(null)
          }}
          className={cn(
            'flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md text-xs font-semibold transition-colors',
            mode === 'smtp'
              ? 'bg-blue-600 text-white shadow-xs'
              : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800',
          )}
        >
          <KeyRound className="w-3.5 h-3.5" />
          App Password / SMTP
        </button>
      </div>

      {mode === 'magic' ? (
        <div className="space-y-3">
          {!challengeToken ? (
            <form onSubmit={handleSendMagicLink} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-300 mb-1">
                    Your Email Address
                  </label>
                  <Input
                    type="email"
                    autoComplete="email"
                    placeholder="you@gmail.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      setError(null)
                    }}
                    aria-label="Email address"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-gray-600 dark:text-gray-300 mb-1">
                    Sender Display Name
                  </label>
                  <Input
                    type="text"
                    placeholder="e.g. Shaurya"
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    aria-label="Sender display name"
                  />
                </div>
              </div>

              {error && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400 break-words">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {isSameAsSessionEmail ? (
                  <>
                    <button
                      type="button"
                      disabled={!emailValid || saving}
                      onClick={() => void handleInstantSessionConnect()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs disabled:opacity-50 transition-colors"
                    >
                      {saving ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Connecting…
                        </>
                      ) : (
                        <>
                          <Zap className="w-4 h-4" />
                          1-Click Connect {trimmedEmail}
                        </>
                      )}
                    </button>
                    <button
                      type="submit"
                      disabled={!emailValid || sendingLink || saving}
                      className="text-xs font-medium text-gray-600 dark:text-gray-300 hover:underline px-2 py-1.5"
                    >
                      {sendingLink ? 'Sending link…' : 'Or verify via inbox link'}
                    </button>
                  </>
                ) : (
                  <button
                    type="submit"
                    disabled={!emailValid || sendingLink}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs disabled:opacity-50 transition-colors"
                  >
                    {sendingLink ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Sending Connect Link…
                      </>
                    ) : (
                      <>
                        <Mail className="w-4 h-4" />
                        Send 1-Click Connect Link
                      </>
                    )}
                  </button>
                )}

                {onCancel && (
                  <Button type="button" variant="secondary" onClick={onCancel} disabled={saving || sendingLink}>
                    Cancel
                  </Button>
                )}
              </div>

              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                No password required — emails send cleanly with SPF/DKIM authentication and prospect replies come directly into <strong>{trimmedEmail || 'your inbox'}</strong>.
              </p>
            </form>
          ) : (
            <form onSubmit={handleVerifyMagicCode} className="space-y-3 rounded-xl bg-white dark:bg-gray-900 border border-emerald-200 dark:border-emerald-800 p-3.5">
              <div className="space-y-1">
                <p className="text-xs sm:text-sm font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  Verification link sent to {challengeEmail}!
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  Click the green <strong>Connect Now</strong> button inside your email (this page updates automatically), OR enter the 6-digit code from the email below:
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6-digit code"
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ''))
                    setError(null)
                  }}
                  className="w-36 font-mono text-center tracking-widest text-sm"
                  aria-label="6-digit verification code"
                />
                <Button type="submit" disabled={code.length < 6 || saving}>
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Verifying…
                    </>
                  ) : (
                    'Verify & Connect'
                  )}
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setChallengeToken(null)
                    setCode('')
                    setError(null)
                  }}
                  className="text-xs font-medium text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 px-2"
                >
                  Change email
                </button>
              </div>

              {error && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400 break-words">
                  {error}
                </p>
              )}
            </form>
          )}
        </div>
      ) : (
        <form onSubmit={handleSmtpSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Input
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(null)
              }}
              aria-label="Email address"
            />
            {detecting && (
              <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Detecting your email provider…
              </p>
            )}
            {provider && (
              <div className="text-xs text-gray-600 dark:text-gray-300 space-y-1">
                <p className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {provider.label} detected
                </p>
                <p>{provider.hint}</p>
                {provider.appPasswordUrl && (
                  <a
                    href={provider.appPasswordUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Create an app password <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
            {unknownProvider && (
              <p className="flex items-start gap-1.5 text-xs text-gray-600 dark:text-gray-300">
                <Info className="w-3.5 h-3.5 mt-px flex-shrink-0" />
                We couldn&apos;t detect your provider automatically. Enter your mail server below (your host or IT team can tell you).
              </p>
            )}
          </div>

          <div className="relative">
            <Input
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder={provider?.passwordLabel ?? 'Password or app password'}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value)
                setError(null)
              }}
              aria-label="Password or app password"
              className="pr-9"
            />
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowAdvanced((s) => !s)}
            className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
            aria-expanded={showAdvanced}
          >
            <ChevronDown className={cn('w-3.5 h-3.5 transition-transform', showAdvanced && 'rotate-180')} />
            Advanced settings
          </button>

          {showAdvanced && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <Input className="sm:col-span-3" placeholder="Sender name (defaults to your profile name)" value={advanced.name} onChange={setAdv('name')} aria-label="Sender name" />
              <Input className="sm:col-span-2" placeholder={`SMTP server${provider ? ` (${provider.smtpHost})` : ' e.g. mail.yourdomain.com'}`} value={advanced.smtpHost} onChange={setAdv('smtpHost')} aria-label="SMTP server" />
              <Input type="number" placeholder={`Port (${provider?.smtpPort ?? 587})`} value={advanced.smtpPort} onChange={setAdv('smtpPort')} aria-label="SMTP port" />
              <Input className="sm:col-span-2" placeholder={`IMAP server for replies${provider ? ` (${provider.imapHost})` : ' e.g. mail.yourdomain.com'}`} value={advanced.imapHost} onChange={setAdv('imapHost')} aria-label="IMAP server" />
              <Input type="number" placeholder={`Port (${provider?.imapPort ?? 993})`} value={advanced.imapPort} onChange={setAdv('imapPort')} aria-label="IMAP port" />
              <Input className="sm:col-span-3" placeholder="Username (defaults to your email)" value={advanced.smtpUser} onChange={setAdv('smtpUser')} aria-label="Username" />
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400 break-words">
              {error}
            </p>
          )}

          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" disabled={!emailValid || !password.trim() || saving}>
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Verifying…
                </>
              ) : (
                'Connect'
              )}
            </Button>
            {onCancel && (
              <Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>
                Cancel
              </Button>
            )}
            <p className="ml-auto text-[11px] text-gray-400 hidden sm:block">
              We test the login before saving. Passwords are encrypted.
            </p>
          </div>
        </form>
      )}
    </div>
  )
}
