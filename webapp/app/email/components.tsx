'use client'

import { Mail, MessageCircle, Pause, Play, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'

export interface BulkEmailJobItem {
  id: string
  name: string
  subject: string
  status: 'sending' | 'paused' | 'completed'
  lastError: string | null
  totalCount: number
  sentCount: number
  failedCount: number
  skippedCount: number
  createdAt: string
  recipients: Array<{ email: string; error: string | null }>
}

export interface WaBroadcastItem {
  id: string
  name: string
  status: 'active' | 'paused' | 'completed'
  totalRecipients: number
  sentCount: number
  failedCount: number
  skippedCount: number
  dailyCap: number
  createdAt: string
}

export type SendRow =
  | { kind: 'email'; job: BulkEmailJobItem }
  | { kind: 'whatsapp'; job: WaBroadcastItem }

export function StepCard({
  step,
  title,
  hint,
  done,
  children,
}: {
  step: number
  title: string
  hint?: string
  done?: boolean
  children: React.ReactNode
}) {
  return (
    <section className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
      <div className="flex items-start gap-3 mb-4">
        <span
          className={cn(
            'flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold',
            done ? 'bg-emerald-600 text-white' : 'bg-blue-600 text-white',
          )}
        >
          {done ? <CheckCircle2 className="w-4 h-4" /> : step}
        </span>
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h2>
          {hint && <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function statusBadge(row: SendRow) {
  const s = row.job.status
  if (s === 'completed') return <Badge variant="green">Done</Badge>
  if (s === 'paused') return <Badge variant="yellow">Paused</Badge>
  return <Badge variant="blue">Sending…</Badge>
}

function counts(row: SendRow) {
  if (row.kind === 'email') {
    const j = row.job
    return { total: j.totalCount, sent: j.sentCount, failed: j.failedCount, skipped: j.skippedCount }
  }
  const j = row.job
  return { total: j.totalRecipients, sent: j.sentCount, failed: j.failedCount, skipped: j.skippedCount }
}

export function SendHistory({
  rows,
  busyId,
  onPause,
  onResume,
  onDelete,
}: {
  rows: SendRow[]
  busyId: string | null
  onPause: (row: SendRow) => void
  onResume: (row: SendRow) => void
  onDelete: (row: SendRow) => void
}) {
  if (rows.length === 0) {
    return (
      <div className="p-10 text-center">
        <Mail className="w-10 h-10 text-gray-200 dark:text-gray-700 mx-auto mb-3" />
        <p className="text-sm text-gray-500 dark:text-gray-400">Nothing sent yet. Your bulk sends will show up here.</p>
      </div>
    )
  }

  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-800">
      {rows.map((row) => {
        const { total, sent, failed, skipped } = counts(row)
        const pct = total > 0 ? Math.round(((sent + failed) / total) * 100) : 100
        const active = row.job.status === 'sending' || row.job.status === 'active'
        const isEmail = row.kind === 'email'
        const key = `${row.kind}_${row.job.id}`
        return (
          <li key={key} className="px-4 sm:px-6 py-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div
                className={cn(
                  'w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0',
                  isEmail ? 'bg-blue-50 dark:bg-blue-900/30' : 'bg-emerald-50 dark:bg-emerald-900/30',
                )}
              >
                {isEmail ? (
                  <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                ) : (
                  <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{row.job.name}</p>
                  {statusBadge(row)}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  {isEmail ? 'Email' : 'WhatsApp'} · {new Date(row.job.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  {' · '}
                  <span className="text-gray-700 dark:text-gray-200 font-medium">{sent} of {total} sent</span>
                  {failed > 0 && <span className="text-red-600 dark:text-red-400"> · {failed} failed</span>}
                  {skipped > 0 && <span> · {skipped} skipped</span>}
                </p>
                <div className="mt-2 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
                  <div
                    className={cn('h-full rounded-full transition-all', isEmail ? 'bg-blue-600' : 'bg-emerald-500')}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {active && (
                  <Button variant="secondary" size="sm" disabled={busyId === key} onClick={() => onPause(row)}>
                    <Pause className="w-3.5 h-3.5" /> Pause
                  </Button>
                )}
                {row.job.status === 'paused' && (
                  <Button variant="secondary" size="sm" disabled={busyId === key} onClick={() => onResume(row)}>
                    <Play className="w-3.5 h-3.5" /> Resume
                  </Button>
                )}
                <Button variant="ghost" size="sm" aria-label="Delete" disabled={busyId === key} onClick={() => onDelete(row)}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            {isEmail && row.job.lastError && row.job.status === 'paused' && (
              <p className="mt-3 flex items-start gap-2 text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800/50 rounded-lg px-3 py-2">
                <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                <span>
                  {row.job.lastError.replace(/[.\s]*$/, '.')} Fix it in <a href="/settings#email-accounts" className="underline font-medium">Settings → Email</a>, then press Resume.
                </span>
              </p>
            )}
            {isEmail && row.job.recipients.length > 0 && (
              <details className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                <summary className="cursor-pointer hover:text-gray-700 dark:hover:text-gray-200">Why did some fail?</summary>
                <ul className="mt-1.5 space-y-1">
                  {row.job.recipients.map((r) => (
                    <li key={r.email}>
                      <span className="font-medium text-gray-700 dark:text-gray-300">{r.email}</span> — {r.error ?? 'Unknown error'}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {!isEmail && active && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                Sent slowly (one every 20–45 seconds, up to {row.job.dailyCap} a day) so your WhatsApp number stays safe.
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export const SAMPLE_CSV = [
  'Name,Email,Phone,Company',
  'Rahul Sharma,rahul@example.com,+919876543210,Acme Pvt Ltd',
  'Priya Singh,priya@example.com,+919812345678,Bright Labs',
  'Amit Verma,amit@example.com,,Northwind',
].join('\n')
