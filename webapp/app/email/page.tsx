'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { Send, Plus, Mail, CheckCircle2, Clock, AlertCircle, X } from 'lucide-react'

interface EmailAccount { id: string; name: string; email: string; smtpHost: string | null; isDefault: boolean }
interface EmailMessage { id: string; to: string; subject: string; status: string; sentAt: string; source?: 'booked' | 'other' }
interface EmailStats { sent: number; opened: number; replied: number; bounced: number }

const STATUS_STYLE: Record<string, string> = {
  sent:    'bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-900 dark:text-blue-200 dark:border-blue-600/50',
  opened:  'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900 dark:text-emerald-200 dark:border-emerald-600/50',
  replied: 'bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-900 dark:text-violet-200 dark:border-violet-600/50',
  bounced: 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-900 dark:text-red-200 dark:border-red-600/50',
}

export default function EmailPage() {
  const { status } = useSession()
  const router = useRouter()
  const [accounts, setAccounts] = useState<EmailAccount[]>([])
  const [messages, setMessages] = useState<EmailMessage[]>([])
  const [serverStats, setServerStats] = useState<EmailStats | null>(null)
  const [statusFilter, setStatusFilter] = useState<'all' | 'opened' | 'replied' | 'bounced'>('all')
  const [showCompose, setShowCompose] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [form, setForm] = useState({ emailAccountId: '', to: '', subject: '', bodyText: '', firstName: '', company: '' })

  const load = useCallback(async () => {
    const [accRes, msgRes] = await Promise.all([
      fetch('/api/email-accounts'),
      fetch('/api/email/messages'),
    ])
    // Keep the user's chosen sender across refreshes.
    if (accRes.ok) { const d = await accRes.json(); setAccounts(d.accounts ?? []); setForm(f => ({ ...f, emailAccountId: f.emailAccountId || (d.accounts?.[0]?.id ?? '') })) }
    if (msgRes.ok) { const d = await msgRes.json(); setMessages(d.messages ?? []); setServerStats(d.stats ?? null) }
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') { router.replace('/login'); return }
    if (status !== 'authenticated') return
    const t = setTimeout(() => load(), 0)
    // Booked Agent and campaign crons send in the background: keep the numbers live.
    const poll = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30_000)
    return () => { clearTimeout(t); clearInterval(poll) }
  }, [status, load, router])

  async function send() {
    setSending(true); setSendError(null)
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, vars: { firstName: form.firstName, company: form.company } }),
    })
    const data = await res.json()
    if (!res.ok) { setSendError(data.error ?? 'Failed to send'); setSending(false); return }
    setShowCompose(false)
    setForm(f => ({ ...f, to: '', subject: '', bodyText: '', firstName: '', company: '' }))
    load()
    setSending(false)
  }

  const stats = serverStats ?? {
    sent:    messages.length,
    opened:  messages.filter(m => m.status === 'opened' || m.status === 'replied').length,
    replied: messages.filter(m => m.status === 'replied').length,
    bounced: messages.filter(m => m.status === 'bounced').length,
  }

  const filteredMessages = messages.filter((m) => {
    if (statusFilter === 'all') return true
    if (statusFilter === 'opened') return m.status === 'opened' || m.status === 'replied'
    return m.status === statusFilter
  })

  return (
    <div className="p-4 md:p-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Email Outreach</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Send personalised emails via your SMTP account</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowCompose(true)}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm px-4 py-2 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" /> Compose Email
          </button>
        </div>
      </div>

      {/* Clickable Stat Filter Tabs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 mb-6">
        {(
          [
            { key: 'all', label: 'Sent', value: stats.sent, icon: Send, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950/50' },
            { key: 'opened', label: 'Opened', value: stats.opened, icon: CheckCircle2, color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950/50' },
            { key: 'replied', label: 'Replied', value: stats.replied, icon: Mail, color: 'text-violet-600 dark:text-violet-400', bg: 'bg-violet-50 dark:bg-violet-950/50' },
            { key: 'bounced', label: 'Bounced', value: stats.bounced, icon: AlertCircle, color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950/50' },
          ] as const
        ).map(({ key, label, value, icon: Icon, color, bg }) => {
          const isSelected = statusFilter === key
          return (
            <button
              key={label}
              type="button"
              aria-pressed={isSelected}
              onClick={() => setStatusFilter((prev) => (prev === key && key !== 'all' ? 'all' : key))}
              className={`text-left bg-white dark:bg-gray-900 border rounded-xl p-4 sm:p-5 flex items-center gap-3 sm:gap-4 transition-all cursor-pointer ${
                isSelected
                  ? 'border-blue-500 ring-2 ring-blue-500/30 shadow-xs'
                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-xs'
              }`}
            >
              <div className={`w-10 h-10 ${bg} rounded-xl flex items-center justify-center flex-shrink-0`}>
                <Icon className={`w-5 h-5 ${color}`} />
              </div>
              <div className="min-w-0">
                <div className="text-2xl font-bold text-gray-900 dark:text-white">{value}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{label}</div>
              </div>
            </button>
          )
        })}
      </div>

      {/* No account warning */}
      {accounts.length === 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-4 sm:p-5 mb-6">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-200 mb-1">No email account connected</p>
          <p className="text-sm text-amber-700 dark:text-amber-300">Go to <a href="/settings" className="underline font-medium">Settings → Email Accounts</a> to add your SMTP credentials first.</p>
        </div>
      )}

      {/* Compose modal */}
      {showCompose && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full max-w-xl mx-4 max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">Compose Email</h2>
              <button onClick={() => setShowCompose(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"><X className="w-5 h-5" /></button>
            </div>

            {sendError && <div className="bg-red-50 border border-red-200 text-red-700 text-sm px-4 py-3 rounded-lg mb-4">{sendError}</div>}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">From account</label>
                <select value={form.emailAccountId} onChange={e => setForm(f => ({ ...f, emailAccountId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600">
                  {accounts.map(a => <option key={a.id} value={a.id}>{a.name} &lt;{a.email}&gt;</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">To</label>
                <input type="email" placeholder="recipient@example.com" value={form.to} onChange={e => setForm(f => ({ ...f, to: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">First name (for {'{{firstName}}'})</label>
                  <input type="text" placeholder="Manish" value={form.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Company (for {'{{company}}'})</label>
                  <input type="text" placeholder="Meesho" value={form.company} onChange={e => setForm(f => ({ ...f, company: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Subject</label>
                <input type="text" placeholder="Hi {{firstName}}, quick intro" value={form.subject} onChange={e => setForm(f => ({ ...f, subject: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Message</label>
                <textarea rows={6} placeholder={"Hi {{firstName}},\n\nI noticed you work at {{company}}..."}
                  value={form.bodyText} onChange={e => setForm(f => ({ ...f, bodyText: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 dark:bg-gray-800 dark:text-white rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none" />
              </div>
            </div>

            <div className="flex gap-3 mt-5">
              <button onClick={send} disabled={sending || !form.emailAccountId || !form.to || !form.subject || !form.bodyText}
                className="flex-1 inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold text-sm py-2.5 rounded-lg transition-colors">
                <Send className="w-4 h-4" />{sending ? 'Sending…' : 'Send Email'}
              </button>
              <button onClick={() => setShowCompose(false)} className="px-4 py-2.5 text-sm text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Sent messages */}
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="px-4 sm:px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
            {statusFilter === 'all' ? 'Sent emails' : `${statusFilter.charAt(0).toUpperCase()}${statusFilter.slice(1)} emails`}
          </h2>
          {statusFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Show all ({messages.length})
            </button>
          )}
        </div>
        {filteredMessages.length === 0 ? (
          <div className="p-8 sm:p-12 text-center">
            <Mail className="w-10 h-10 text-gray-200 dark:text-gray-700 mx-auto mb-3" />
            <p className="text-gray-500 dark:text-gray-400 text-sm">
              {messages.length === 0
                ? 'No emails sent yet. Click Compose to send your first.'
                : `No ${statusFilter} emails yet.`}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {filteredMessages.map(m => (
              <div key={m.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 sm:px-6 py-3.5 sm:py-4 hover:bg-gray-50 dark:hover:bg-gray-800">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{m.subject}</p>
                  <p className="text-xs text-gray-400 mt-0.5 truncate">
                    To: {m.to}
                    {m.source === 'booked' && <span className="ml-2 text-blue-600 dark:text-blue-400">· via Booked Agent</span>}
                  </p>
                </div>
                <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${STATUS_STYLE[m.status] ?? 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'}`}>
                    {m.status}
                  </span>
                  <span className="text-xs text-gray-400 whitespace-nowrap flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {new Date(m.sentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
