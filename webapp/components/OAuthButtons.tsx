'use client'

import { useEffect, useRef, useState } from 'react'
import { getProviders, signIn } from 'next-auth/react'
import { Loader2 } from 'lucide-react'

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

const BUTTONS = [
  { provider: 'google', label: 'Google', Icon: GoogleIcon },
  { provider: 'github', label: 'GitHub', Icon: GitHubIcon },
]

interface ProviderMeta {
  id: string
  callbackUrl?: string
}

/**
 * OAuth sign-in buttons for /login and /signup.
 * Also guards against cross-origin PKCE cookie mismatches (e.g. clicking Google
 * on a `*.vercel.app` preview URL or `www.` subdomain when `NEXTAUTH_URL` points
 * to `https://outreachai.in`) by initiating OAuth on the exact callback origin.
 */
export function OAuthButtons({ callbackUrl, dividerText }: { callbackUrl: string; dividerText: string }) {
  const [providerMap, setProviderMap] = useState<Record<string, ProviderMeta> | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  const autoStartedRef = useRef(false)

  useEffect(() => {
    let active = true
    getProviders()
      .then((p) => {
        if (!active) return
        setProviderMap((p as Record<string, ProviderMeta> | null) ?? {})
      })
      .catch(() => {
        if (active) setProviderMap({})
      })
    return () => {
      active = false
    }
  }, [])

  // Auto-resume OAuth when redirected here from a preview/www host (`?oauth=google`)
  useEffect(() => {
    if (!providerMap || autoStartedRef.current || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const autoProvider = params.get('oauth')
    if (!autoProvider || !providerMap[autoProvider]) return

    const requestedCb = params.get('callbackUrl') || callbackUrl
    const safeCb = requestedCb.startsWith('/') && !requestedCb.startsWith('//') ? requestedCb : callbackUrl
    autoStartedRef.current = true
    setLoading(autoProvider)
    signIn(autoProvider, { callbackUrl: safeCb })
  }, [providerMap, callbackUrl])

  function handleOAuthClick(provider: string) {
    setLoading(provider)
    if (typeof window !== 'undefined') {
      const cbUrl = providerMap?.[provider]?.callbackUrl
      if (cbUrl) {
        try {
          const callbackOrigin = new URL(cbUrl).origin
          if (callbackOrigin && callbackOrigin !== window.location.origin) {
            // Hop to canonical origin first so __Secure-authjs.pkce.code_verifier
            // is set on the exact domain that receives /api/auth/callback/<provider>.
            const target = new URL(window.location.pathname, callbackOrigin)
            target.searchParams.set('oauth', provider)
            target.searchParams.set('callbackUrl', callbackUrl)
            window.location.assign(target.toString())
            return
          }
        } catch {
          // Fall through to standard signIn
        }
      }
    }
    signIn(provider, { callbackUrl })
  }

  const visible = BUTTONS.filter((b) => Boolean(providerMap?.[b.provider]))
  if (visible.length === 0) return null

  return (
    <>
      <div className={visible.length > 1 ? 'grid grid-cols-2 gap-2 mb-4' : 'grid grid-cols-1 gap-2 mb-4'}>
        {visible.map(({ provider, label, Icon }) => (
          <button
            key={provider}
            type="button"
            onClick={() => handleOAuthClick(provider)}
            disabled={loading !== null}
            className="flex items-center justify-center gap-2 border border-gray-300 dark:border-gray-700 rounded-lg py-3 text-sm font-medium text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors disabled:opacity-60"
          >
            {loading === provider ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon />}
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3 mb-4">
        <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
        <span className="text-xs text-gray-400">{dividerText}</span>
        <div className="flex-1 h-px bg-gray-200 dark:bg-gray-700" />
      </div>
    </>
  )
}
