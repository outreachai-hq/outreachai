'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import Link from 'next/link'
import { useSession, signIn } from 'next-auth/react'
import {
  CheckCircle2,
  RefreshCw,
  ExternalLink,
  Loader2,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Sparkles,
} from 'lucide-react'

type Step = 'connecting' | 'login' | 'linked'

interface TokenPayload {
  token: string
  email: string
  plan: string
}

function LinkedInIcon() {
  return (
    <div className="w-16 h-16 rounded-xl flex items-center justify-center" style={{ backgroundColor: '#0A66C2' }}>
      <span className="text-white font-black text-3xl leading-none" style={{ fontFamily: 'Georgia, serif' }}>in</span>
    </div>
  )
}

function AppIcon() {
  return (
    <div className="w-16 h-16 rounded-xl flex items-center justify-center bg-white border-2 border-blue-100 shadow-md">
      <span className="font-black text-3xl leading-none" style={{ color: '#0A66C2', fontFamily: 'Georgia, serif' }}>in</span>
    </div>
  )
}

function LinkChain({ active }: { active: boolean }) {
  return (
    <div className="flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className={`w-2.5 h-2.5 rounded-full transition-all duration-300 ${
            active ? 'bg-blue-500' : 'bg-gray-300'
          }`}
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </div>
  )
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
    </svg>
  )
}

function GitHubIcon() {
  return (
    <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/>
    </svg>
  )
}

export default function WelcomeExtensionPage() {
  const { update } = useSession()
  const [step, setStep] = useState<Step>('connecting')
  const [checking, setChecking] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [connectingDemo, setConnectingDemo] = useState(false)
  const [oauthLoading, setOauthLoading] = useState<string | null>(null)
  const [tokenData, setTokenData] = useState<TokenPayload | null>(null)
  const [extensionSynced, setExtensionSynced] = useState(false)
  const [showManualToken, setShowManualToken] = useState(false)
  const [copied, setCopied] = useState(false)

  const tokenDataRef = useRef<TokenPayload | null>(null)
  const initialCheckDoneRef = useRef(false)

  const broadcastAuth = useCallback((payload: TokenPayload) => {
    window.postMessage(
      {
        type: 'OUTREACHAI_EXT_AUTH',
        token: payload.token,
        email: payload.email,
        plan: payload.plan,
        apiBase: window.location.origin,
      },
      window.location.origin
    )
  }, [])

  const fetchAndSyncToken = useCallback(
    async (opts?: { allowDemoSandbox?: boolean }): Promise<boolean> => {
      setError('')
      try {
        const res = await fetch('/api/extension/session-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts?.allowDemoSandbox ? { allowDemoSandbox: true } : {}),
        })
        if (!res.ok) {
          if (res.status === 401) {
            setStep('login')
            return false
          }
          const errData = await res.json().catch(() => ({}))
          setError(errData.error || 'Could not generate extension session token. Please try refreshing.')
          setStep('login')
          return false
        }
        const data = await res.json()
        const payload: TokenPayload = {
          token: data.token,
          email: data.email || '',
          plan: data.plan || 'free',
        }
        tokenDataRef.current = payload
        setTokenData(payload)
        broadcastAuth(payload)
        setStep('linked')
        return true
      } catch {
        setError('Connection error while linking extension. Please try again.')
        setStep('login')
        return false
      }
    },
    [broadcastAuth],
  )

  // Listen for acknowledgments and ready signals from extension/auth-bridge.js
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'OUTREACHAI_EXT_AUTH_ACK') {
        setExtensionSynced(true)
      } else if (event.data?.type === 'OUTREACHAI_EXT_READY' && tokenDataRef.current) {
        broadcastAuth(tokenDataRef.current)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [broadcastAuth])

  // Rely on POST /api/extension/session-token ({}) to detect real cookie-backed sign-in
  // instead of useSession(), so zero-cookie users see the real Sign-In form.
  useEffect(() => {
    if (initialCheckDoneRef.current) return
    initialCheckDoneRef.current = true
    void fetchAndSyncToken({ allowDemoSandbox: false })
  }, [fetchAndSyncToken])

  async function handleOAuth(provider: string) {
    setError('')
    setOauthLoading(provider)
    await signIn(provider, { callbackUrl: '/welcome-extension' })
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoggingIn(true)
    try {
      const result = await signIn('credentials', {
        email,
        password,
        redirect: false,
      })
      if (!result?.ok) {
        setError('Invalid email or password')
        setLoggingIn(false)
        return
      }
      await update()
      setStep('connecting')
      await fetchAndSyncToken({ allowDemoSandbox: false })
    } catch {
      setError('Connection error. Please try again.')
    }
    setLoggingIn(false)
  }

  async function handleConnectDemoAccount() {
    setError('')
    setConnectingDemo(true)
    try {
      setStep('connecting')
      const ok = await fetchAndSyncToken({ allowDemoSandbox: true })
      if (!ok) {
        setError('Demo sandbox account is not available right now.')
      }
    } finally {
      setConnectingDemo(false)
    }
  }

  async function handleRefresh() {
    setChecking(true)
    setError('')
    try {
      await update()
      await fetchAndSyncToken({ allowDemoSandbox: false })
    } finally {
      setChecking(false)
    }
  }

  async function handleCopyToken() {
    if (!tokenData?.token) return
    try {
      await navigator.clipboard.writeText(tokenData.token)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable
    }
  }

  const connectedEmail = tokenData?.email || ''

  return (
    <div
      className="min-h-screen flex items-center justify-center px-4 py-8"
      style={{ background: 'linear-gradient(135deg, #dbeafe 0%, #ede9fe 50%, #dbeafe 100%)' }}
    >
      <div className="bg-white rounded-2xl shadow-xl border border-gray-100 w-full max-w-md p-8 sm:p-10 text-center">
        {/* Logo */}
        <div className="flex items-center justify-center gap-2 mb-8">
          <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ backgroundColor: '#0A66C2' }}>
            <span className="text-white font-black text-sm leading-none" style={{ fontFamily: 'Georgia, serif' }}>in</span>
          </div>
          <span className="text-lg font-extrabold text-gray-900">
            OutReachAI<span style={{ color: '#0A66C2' }}>.in</span>
          </span>
        </div>

        {/* Step: connecting */}
        {step === 'connecting' && (
          <>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Linking your accounts...</h1>
            <p className="text-gray-500 text-sm mb-10">Syncing your OutReachAI session with the Chrome extension.</p>
            <div className="flex items-center justify-center gap-5 mb-10">
              <LinkedInIcon />
              <LinkChain active={true} />
              <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
              <LinkChain active={true} />
              <AppIcon />
            </div>
          </>
        )}

        {/* Step: login */}
        {step === 'login' && (
          <>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">Connect your account</h1>
            <p className="text-gray-500 text-sm mb-6">Sign in to link the extension with your OutReachAI dashboard.</p>

            <div className="flex items-center justify-center gap-5 mb-6">
              <LinkedInIcon />
              <div className="flex items-center gap-1">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="w-2.5 h-2.5 rounded-full bg-gray-300" />
                ))}
              </div>
              <AppIcon />
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-3.5 py-2.5 rounded-lg mb-4 text-left">
                {error}
              </div>
            )}

            {/* OAuth buttons */}
            <div className="space-y-2.5 mb-4">
              <button
                type="button"
                onClick={() => handleOAuth('google')}
                disabled={oauthLoading !== null || loggingIn || connectingDemo}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors disabled:opacity-60"
              >
                {oauthLoading === 'google' ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
                Continue with Google
              </button>
              <button
                type="button"
                onClick={() => handleOAuth('github')}
                disabled={oauthLoading !== null || loggingIn || connectingDemo}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors disabled:opacity-60"
              >
                {oauthLoading === 'github' ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitHubIcon />}
                Continue with GitHub
              </button>
            </div>

            <div className="flex items-center gap-3 my-4">
              <div className="flex-1 h-px bg-gray-200" />
              <span className="text-xs text-gray-400">or sign in with email</span>
              <div className="flex-1 h-px bg-gray-200" />
            </div>

            <form onSubmit={handleLogin} className="space-y-3 mb-4">
              <input
                type="email"
                required
                placeholder="your@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <input
                type="password"
                required
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={loggingIn || oauthLoading !== null || connectingDemo}
                className="w-full py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-60 transition-colors"
                style={{ backgroundColor: '#0A66C2' }}
              >
                {loggingIn ? 'Connecting...' : 'Connect to Dashboard'}
              </button>
            </form>

            {/* Secondary Demo Sandbox button */}
            <button
              type="button"
              onClick={handleConnectDemoAccount}
              disabled={connectingDemo || loggingIn || oauthLoading !== null}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 mb-3 border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100/70 text-indigo-700 rounded-lg text-xs font-semibold transition-colors disabled:opacity-60"
            >
              {connectingDemo ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 flex-shrink-0" />
              )}
              <span>Connect Hackathon Demo Account (demo@booked.agent)</span>
            </button>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRefresh}
                disabled={checking || connectingDemo}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
                Refresh account
              </button>
              <a
                href="https://www.linkedin.com"
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 flex items-center justify-center gap-2 py-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                Open LinkedIn
              </a>
            </div>

            <p className="text-xs text-gray-400 mt-5">
              No account?{' '}
              <Link href="/signup" className="text-blue-600 hover:underline">
                Create one free →
              </Link>
            </p>
          </>
        )}

        {/* Step: linked successfully */}
        {step === 'linked' && (
          <>
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
              <CheckCircle2 className="w-8 h-8 text-green-500" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-2">You&apos;re all set!</h1>
            <p className="text-sm font-medium text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-3 py-1.5 inline-block mb-3">
              Connected as {connectedEmail}
            </p>
            <p className="text-gray-500 text-sm mb-6">
              {extensionSynced
                ? 'Your Chrome extension has been synced automatically. Open any LinkedIn profile to start sending personalized outreach.'
                : 'Your account is authenticated. Open any LinkedIn profile to start sending personalized outreach.'}
            </p>

            <div className="flex items-center justify-center gap-5 mb-6">
              <LinkedInIcon />
              <div className="flex items-center gap-1">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="w-2.5 h-2.5 rounded-full bg-green-500" />
                ))}
              </div>
              <AppIcon />
            </div>

            <div className="space-y-3">
              <a
                href="https://www.linkedin.com"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold text-white transition-colors"
                style={{ backgroundColor: '#0A66C2' }}
              >
                <ExternalLink className="w-4 h-4" />
                Open LinkedIn →
              </a>
              <Link
                href="/dashboard"
                className="w-full flex items-center justify-center py-2.5 border border-gray-200 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
              >
                Go to Dashboard →
              </Link>
              {!extensionSynced && (
                <button
                  type="button"
                  onClick={() => tokenData && broadcastAuth(tokenData)}
                  disabled={checking}
                  className="w-full flex items-center justify-center gap-2 py-2 text-xs font-medium text-gray-500 hover:text-gray-700 transition-colors disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                  Re-sync with Chrome extension
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setTokenData(null)
                  tokenDataRef.current = null
                  setStep('login')
                }}
                className="w-full py-1.5 text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors"
              >
                Use a different account
              </button>
            </div>

            {/* Collapsible manual token copy fallback */}
            {tokenData?.token && (
              <div className="mt-6 pt-4 border-t border-gray-100 text-left">
                <button
                  type="button"
                  onClick={() => setShowManualToken((prev) => !prev)}
                  className="w-full flex items-center justify-between text-xs text-gray-500 hover:text-gray-700 font-medium"
                >
                  <span>Extension not installed yet? Manual token fallback</span>
                  {showManualToken ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
                {showManualToken && (
                  <div className="mt-3 p-3 bg-gray-50 border border-gray-200 rounded-lg space-y-2">
                    <p className="text-[11px] text-gray-500">
                      Copy your 30-day extension session token below if the automatic handoff did not run:
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[11px] font-mono bg-white border border-gray-200 rounded px-2 py-1.5 text-gray-700 truncate">
                        {tokenData.token}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyToken}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white border border-gray-300 rounded text-xs font-medium text-gray-700 hover:bg-gray-100 flex-shrink-0"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-green-600" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
