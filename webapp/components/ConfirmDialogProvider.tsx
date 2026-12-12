'use client'

import { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react'
import { AlertTriangle, X } from 'lucide-react'

export interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'danger' | 'default'
}

export interface PromptOptions {
  title: string
  description?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  cancelLabel?: string
  inputType?: 'text' | 'url' | 'email'
}

interface DialogContextValue {
  confirm: (options: ConfirmOptions | string) => Promise<boolean>
  prompt: (options: PromptOptions | string) => Promise<string | null>
}

const DialogContext = createContext<DialogContextValue | null>(null)

export function ConfirmDialogProvider({ children }: { children: React.ReactNode }) {
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null)
  const confirmResolve = useRef<((val: boolean) => void) | null>(null)

  const [promptState, setPromptState] = useState<PromptOptions | null>(null)
  const [promptValue, setPromptValue] = useState('')
  const promptResolve = useRef<((val: string | null) => void) | null>(null)
  const promptInputRef = useRef<HTMLInputElement>(null)

  const confirm = useCallback((input: ConfirmOptions | string): Promise<boolean> => {
    const opts: ConfirmOptions =
      typeof input === 'string'
        ? { title: 'Confirm action', description: input, variant: 'danger', confirmLabel: 'Confirm' }
        : input
    return new Promise((resolve) => {
      confirmResolve.current = resolve
      setConfirmState(opts)
    })
  }, [])

  const closeConfirm = useCallback((result: boolean) => {
    setConfirmState(null)
    confirmResolve.current?.(result)
    confirmResolve.current = null
  }, [])

  const prompt = useCallback((input: PromptOptions | string): Promise<string | null> => {
    const opts: PromptOptions =
      typeof input === 'string'
        ? { title: input, confirmLabel: 'Continue' }
        : input
    return new Promise((resolve) => {
      promptResolve.current = resolve
      setPromptValue(opts.defaultValue ?? '')
      setPromptState(opts)
    })
  }, [])

  const closePrompt = useCallback((result: string | null) => {
    setPromptState(null)
    promptResolve.current?.(result)
    promptResolve.current = null
  }, [])

  useEffect(() => {
    if (promptState) {
      setTimeout(() => promptInputRef.current?.focus(), 20)
    }
  }, [promptState])

  useEffect(() => {
    if (!confirmState && !promptState) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (confirmState) closeConfirm(false)
        if (promptState) closePrompt(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmState, promptState, closeConfirm, closePrompt])

  return (
    <DialogContext.Provider value={{ confirm, prompt }}>
      {children}

      {/* Confirm modal */}
      {confirmState && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={() => closeConfirm(false)}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              {confirmState.variant === 'danger' && (
                <div className="flex-shrink-0 w-9 h-9 rounded-full bg-red-50 dark:bg-red-950/60 flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                  {confirmState.title}
                </h2>
                {confirmState.description && (
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
                    {confirmState.description}
                  </p>
                )}
              </div>
              <button
                onClick={() => closeConfirm(false)}
                aria-label="Close"
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                {confirmState.cancelLabel ?? 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 text-sm font-semibold text-white rounded-lg transition-colors ${
                  confirmState.variant === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {confirmState.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Prompt modal */}
      {promptState && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={() => closePrompt(null)}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold text-gray-900 dark:text-white">
                {promptState.title}
              </h2>
              <button
                onClick={() => closePrompt(null)}
                aria-label="Close"
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {promptState.description && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                {promptState.description}
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                closePrompt(promptValue.trim() ? promptValue.trim() : null)
              }}
            >
              <input
                ref={promptInputRef}
                type={promptState.inputType ?? 'text'}
                value={promptValue}
                onChange={(e) => setPromptValue(e.target.value)}
                placeholder={promptState.placeholder ?? ''}
                className="w-full px-3 py-2.5 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <div className="flex items-center justify-end gap-2 mt-5">
                <button
                  type="button"
                  onClick={() => closePrompt(null)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  {promptState.cancelLabel ?? 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={!promptValue.trim()}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {promptState.confirmLabel ?? 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DialogContext.Provider>
  )
}

export function useConfirm() {
  const ctx = useContext(DialogContext)
  if (!ctx) {
    return async (opts: ConfirmOptions | string) => {
      const msg = typeof opts === 'string' ? opts : opts.description ?? opts.title
      return typeof window !== 'undefined' ? window.confirm(msg) : false
    }
  }
  return ctx.confirm
}

export function usePrompt() {
  const ctx = useContext(DialogContext)
  if (!ctx) {
    return async (opts: PromptOptions | string) => {
      const msg = typeof opts === 'string' ? opts : opts.title
      return typeof window !== 'undefined' ? window.prompt(msg) : null
    }
  }
  return ctx.prompt
}
