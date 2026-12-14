'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Sparkles, Settings, ArrowRight, Loader2 } from 'lucide-react'

interface AiConfigResponse {
  configured?: string[] | { anthropic?: boolean; openai?: boolean; gemini?: boolean }
}

function hasAnyConfiguredProvider(data: AiConfigResponse | null | undefined): boolean {
  if (!data?.configured) return false
  if (Array.isArray(data.configured)) {
    return data.configured.length > 0
  }
  if (typeof data.configured === 'object') {
    return Object.values(data.configured).some(Boolean)
  }
  return false
}

export interface UseAiConfiguredOptions {
  allowBuiltInFallback?: boolean
}

export function useAiConfigured(options?: UseAiConfiguredOptions) {
  const allowFallback = Boolean(options?.allowBuiltInFallback)
  const [externalState, setExternalState] = useState<'loading' | 'configured' | 'missing'>('loading')

  useEffect(() => {
    let active = true
    fetch('/api/ai/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: AiConfigResponse | null) => {
        if (!active) return
        setExternalState(hasAnyConfiguredProvider(data) ? 'configured' : 'missing')
      })
      .catch(() => {
        if (active) setExternalState('missing')
      })
    return () => {
      active = false
    }
  }, [])

  if (allowFallback) {
    return 'configured' as const
  }

  return externalState
}

export function BuiltInAiStatusBanner() {
  const externalStatus = useAiConfigured({ allowBuiltInFallback: false })

  if (externalStatus !== 'missing') return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 md:px-6 py-2 bg-indigo-50/80 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900/60 text-xs text-indigo-900 dark:text-indigo-200">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
        Built-in Workspace AI active · Add BYOK key in Settings for custom LLMs
      </span>
      <Link
        href="/settings#ai-providers"
        className="inline-flex items-center gap-1 font-semibold text-indigo-700 dark:text-indigo-300 hover:underline"
      >
        Configure BYOK <ArrowRight className="w-3 h-3" />
      </Link>
    </div>
  )
}

interface NoAiProviderGateProps {
  children: React.ReactNode
  featureName?: string
  allowBuiltInFallback?: boolean
}

export function NoAiProviderGate({
  children,
  featureName = 'this feature',
  allowBuiltInFallback = false,
}: NoAiProviderGateProps) {
  const status = useAiConfigured({ allowBuiltInFallback })
  const router = useRouter()

  if (allowBuiltInFallback) {
    return (
      <>
        <BuiltInAiStatusBanner />
        {children}
      </>
    )
  }

  if (status === 'loading') {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="w-5 h-5 animate-spin text-gray-400" />
      </div>
    )
  }

  if (status === 'missing') {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 text-center">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-purple-500 to-blue-600 flex items-center justify-center mb-6 shadow-lg">
          <Sparkles className="w-8 h-8 text-white" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
          Set up your AI provider first
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-sm mb-8">
          To use {featureName}, add an API key for Anthropic, OpenAI, or Google Gemini in Settings.
        </p>
        <button
          onClick={() => router.push('/settings#ai-providers')}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-colors shadow-sm"
        >
          <Settings className="w-4 h-4" />
          Go to Settings
          <ArrowRight className="w-4 h-4" />
        </button>
        <p className="text-xs text-gray-400 mt-4">
          Your key is encrypted and stored securely — never shared.
        </p>
      </div>
    )
  }

  return <>{children}</>
}
