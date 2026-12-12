'use client'

import { createContext, useContext, useState, useCallback, useRef } from 'react'
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react'

export type ToastVariant = 'success' | 'error' | 'info'

export interface ToastOptions {
  title: string
  description?: string
  variant?: ToastVariant
  durationMs?: number
  action?: {
    label: string
    onClick: () => void
  }
}

interface ToastItem extends ToastOptions {
  id: string
  variant: ToastVariant
}

interface ToastContextValue {
  toast: (options: ToastOptions | string) => string
  dismiss: (id: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const dismiss = useCallback((id: string) => {
    const timer = timers.current.get(id)
    if (timer) {
      clearTimeout(timer)
      timers.current.delete(id)
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const toast = useCallback(
    (input: ToastOptions | string): string => {
      const opts: ToastOptions = typeof input === 'string' ? { title: input } : input
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const variant: ToastVariant = opts.variant ?? 'info'
      const durationMs = opts.durationMs ?? (opts.action ? 5500 : 4000)

      setToasts((prev) => [...prev.slice(-4), { ...opts, id, variant }])

      if (durationMs > 0) {
        const timer = setTimeout(() => dismiss(id), durationMs)
        timers.current.set(id, timer)
      }
      return id
    },
    [dismiss]
  )

  return (
    <ToastContext.Provider value={{ toast, dismiss }}>
      {children}
      {/* Toast viewport */}
      <div
        aria-live="polite"
        className="fixed bottom-20 md:bottom-5 right-4 z-[100] flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl shadow-lg border text-sm backdrop-blur-sm transition-all ${
              t.variant === 'success'
                ? 'bg-white dark:bg-gray-900 border-emerald-200 dark:border-emerald-800/60 text-gray-900 dark:text-white'
                : t.variant === 'error'
                ? 'bg-white dark:bg-gray-900 border-red-200 dark:border-red-800/60 text-gray-900 dark:text-white'
                : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white'
            }`}
          >
            <div className="flex-shrink-0 mt-0.5">
              {t.variant === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              ) : t.variant === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400" />
              ) : (
                <Info className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-medium leading-snug">{t.title}</p>
              {t.description && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">
                  {t.description}
                </p>
              )}
              {t.action && (
                <button
                  onClick={() => {
                    t.action?.onClick()
                    dismiss(t.id)
                  }}
                  className="mt-2 inline-flex items-center text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {t.action.label}
                </button>
              )}
            </div>
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="flex-shrink-0 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-0.5 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) {
    // Graceful no-op fallback for isolated component tests
    return {
      toast: () => '',
      dismiss: () => {},
    }
  }
  return ctx
}
