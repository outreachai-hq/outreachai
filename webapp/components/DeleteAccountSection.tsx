'use client'

import { useState } from 'react'
import { signOut } from 'next-auth/react'
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react'
import { deleteAnalyticsProfile } from '@/lib/analytics'
import { cn } from '@/lib/cn'

export function DeleteAccountSection({ hidden = false }: { hidden?: boolean } = {}) {
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleDelete() {
    if (confirmText !== 'DELETE') return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/settings/profile', { method: 'DELETE' })
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        setError(json.error || 'Could not delete account')
        return
      }
      await deleteAnalyticsProfile()
      await signOut({ callbackUrl: '/' })
    } catch {
      setError('Network error deleting account')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      id="danger-zone"
      hidden={hidden}
      className={cn('bg-white dark:bg-gray-900 border border-rose-200 dark:border-rose-900/60 rounded-2xl p-4 sm:p-6 space-y-4', hidden && 'hidden')}
    >
      <div className="flex items-start gap-3">
        <div className="flex items-center justify-center w-9 h-9 bg-rose-50 dark:bg-rose-950 rounded-lg flex-shrink-0">
          <AlertTriangle className="w-5 h-5 text-rose-600" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">
            Delete Account &amp; Data
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Permanently deletes your user profile, leads, Booked agents, email accounts, and stored API keys.
          </p>
        </div>
      </div>

      {error && (
        <p className="text-xs text-rose-600 bg-rose-50 dark:bg-rose-950/30 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder='Type "DELETE" to confirm'
          aria-label="Type DELETE to confirm account deletion"
          className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-1.5 text-xs text-gray-900 dark:text-gray-100"
        />
        <button
          type="button"
          disabled={confirmText !== 'DELETE' || busy}
          onClick={() => void handleDelete()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-40 transition-colors"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
          Permanently Delete Account
        </button>
      </div>
    </section>
  )
}
