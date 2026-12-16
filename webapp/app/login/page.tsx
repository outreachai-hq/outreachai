'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { OAuthButtons } from '@/components/OAuthButtons'

function LoginForm() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const isExtension = searchParams.get('source') === 'extension'
  const redirectTarget = isExtension ? '/welcome-extension' : '/dashboard'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const result = await signIn('credentials', { email, password, redirect: false })
    // AccessDenied = the owner has restricted access (kill-switch lockdown), which is
    // distinct from wrong credentials and must never fall through to the dashboard.
    if (result?.error === 'AccessDenied') {
      setError('Access to this app is currently restricted by the owner. Please ask the owner to grant you access.')
      setLoading(false)
      return
    }
    if (!result?.ok || result.error) {
      setError('Invalid email or password')
      setLoading(false)
      return
    }
    router.push(redirectTarget)
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex flex-col items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="flex items-center justify-center gap-2 mb-8">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ backgroundColor: '#0A66C2' }}>
            <span className="text-white font-black text-sm leading-none" style={{ fontFamily: 'Georgia, serif' }}>in</span>
          </div>
          <span className="text-xl font-extrabold text-gray-900 dark:text-white tracking-tight">
            OutReachAI<span style={{ color: '#0A66C2' }}>.in</span>
          </span>
        </div>

        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-sm p-8">
          {isExtension && (
            <div className="mb-5 px-3.5 py-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 flex items-center gap-2.5">
              <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-400 flex-shrink-0" />
              <p className="text-xs font-medium text-blue-800 dark:text-blue-200">
                Sign in to connect your OutreachAI Chrome Extension
              </p>
            </div>
          )}

          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-1">Welcome back</h1>
          <p className="text-sm text-gray-500 mb-3">Sign in to your account to continue</p>

          {/* Public demo hint — shown while the product is in open testing. */}
          <div className="mb-5 px-3 py-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-100 dark:border-blue-900/60 space-y-1.5">
            <p className="text-[11px] text-blue-700 dark:text-blue-200 leading-snug">
              <span className="font-semibold">Want to look around first?</span>{' '}
              Use{' '}
              <code className="font-mono text-[11px] bg-white dark:bg-gray-900 px-1 py-0.5 rounded">demo@booked.agent</code>
              {' / '}
              <code className="font-mono text-[11px] bg-white dark:bg-gray-900 px-1 py-0.5 rounded">BookedDemo123!</code>
              {' '}(or <code className="font-mono text-[11px] bg-white dark:bg-gray-900 px-1 py-0.5 rounded">akhilesh@demo.com</code> / <code className="font-mono text-[11px] bg-white dark:bg-gray-900 px-1 py-0.5 rounded">password123</code>).
            </p>
            <button
              type="button"
              onClick={() => {
                setEmail('demo@booked.agent')
                setPassword('BookedDemo123!')
              }}
              className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 underline cursor-pointer"
            >
              Auto-fill Hackathon Judge Demo Credentials →
            </button>
          </div>

          <OAuthButtons callbackUrl={redirectTarget} dividerText="or sign in with email" />

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Email address
              </label>
              <input id="email" type="email" required value={email}
                onChange={e => setEmail(e.target.value)} placeholder="you@example.com"
                className="w-full px-3 py-3 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-gray-100 bg-white dark:bg-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
                Password
              </label>
              <input id="password" type="password" required autoComplete="current-password" value={password}
                onChange={e => setPassword(e.target.value)} placeholder="••••••••"
                className="w-full px-3 py-3 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-gray-100 bg-white dark:bg-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition"
              />
            </div>

            <div className="text-right -mt-1">
              <Link href="/forgot-password" className="text-xs text-blue-600 hover:underline">Forgot password?</Link>
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg">{error}</div>
            )}

            <button type="submit" disabled={loading}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold py-3 rounded-lg transition-colors text-sm">
              {loading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-6">
            Don&apos;t have an account?{' '}
            <Link href="/signup" className="text-blue-600 hover:text-blue-700 font-medium">Sign up</Link>
          </p>
        </div>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-gray-50 dark:bg-gray-950" />}>
      <LoginForm />
    </Suspense>
  )
}
