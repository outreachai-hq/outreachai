'use client'

import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, ExternalLink, Eye, EyeOff, Info, Loader2 } from 'lucide-react'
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
 * "Email + app password" mailbox connect. The server detects SMTP/IMAP from
 * the address, verifies the login, and saves IMAP so replies are tracked.
 */
export function ConnectEmailForm({ onConnected, onCancel, className }: Props) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  // Detection result for a specific address; provider null = unknown provider.
  const [detected, setDetected] = useState<{ email: string; provider: DetectedProvider | null } | null>(null)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [advanced, setAdvanced] = useState(EMPTY_ADVANCED)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedEmail = email.trim().toLowerCase()
  const emailValid = EMAIL_RE.test(trimmedEmail)
  const detectedForEmail = detected?.email === trimmedEmail ? detected : null
  const provider = detectedForEmail?.provider ?? null
  const detecting = emailValid && !detectedForEmail
  const unknownProvider = Boolean(detectedForEmail && !detectedForEmail.provider)

  // Detect the provider shortly after the user stops typing.
  useEffect(() => {
    if (!emailValid) return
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
    return () => { clearTimeout(timer); controller.abort() }
  }, [trimmedEmail, emailValid])

  const setAdv = (key: keyof typeof EMPTY_ADVANCED) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAdvanced((a) => ({ ...a, [key]: e.target.value }))

  async function handleSubmit(e: React.FormEvent) {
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
    <form
      onSubmit={handleSubmit}
      className={cn('border border-emerald-200 dark:border-emerald-900 rounded-xl bg-emerald-50/60 dark:bg-gray-800 p-4 space-y-3', className)}
    >
      <div>
        <p className="text-sm font-semibold text-gray-900 dark:text-white">Connect your email</p>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
          Gmail, Google Workspace, Outlook, Microsoft 365, Zoho, Yahoo, iCloud and most other mailboxes. We set up the servers for you.
        </p>
      </div>

      <div className="space-y-1.5">
        <Input
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError(null) }}
          aria-label="Email address"
          autoFocus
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
          onChange={(e) => { setPassword(e.target.value); setError(null) }}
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
        <p role="alert" className="text-xs text-red-600 dark:text-red-400 break-words">{error}</p>
      )}

      <div className="flex items-center gap-2 pt-1">
        <Button type="submit" disabled={!emailValid || !password.trim() || saving}>
          {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Verifying…</> : 'Connect'}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
        )}
        <p className="ml-auto text-[11px] text-gray-400 hidden sm:block">We test the login before saving. Passwords are encrypted.</p>
      </div>
    </form>
  )
}
