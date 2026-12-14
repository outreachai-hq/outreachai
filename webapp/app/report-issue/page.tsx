'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Bug, Sparkles, MessageSquare, Send, CheckCircle2, ArrowLeft, AlertCircle } from 'lucide-react'

const TYPES = [
  { value: 'bug',     label: 'Bug report',     icon: Bug,           desc: 'Something is broken or not working as expected' },
  { value: 'feature', label: 'Feature request', icon: Sparkles,      desc: 'Suggest a new feature or improvement' },
  { value: 'other',   label: 'Other',           icon: MessageSquare, desc: 'General feedback or questions' },
]

export default function ReportIssuePage() {
  const [type,        setType]        = useState('bug')
  const [title,       setTitle]       = useState('')
  const [description, setDescription] = useState('')
  const [email,       setEmail]       = useState('')
  const [submitting,  setSubmitting]  = useState(false)
  const [submitted,   setSubmitted]   = useState(false)
  const [error,       setError]       = useState<string | null>(null)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim() || !description.trim()) return
    setSubmitting(true); setError(null)
    const url = typeof window !== 'undefined' ? window.location.href : ''
    const res = await fetch('/api/issues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, title, description, email, url }),
    })
    const data = await res.json()
    if (!res.ok) { setError(data.error ?? 'Failed to submit — please try again'); setSubmitting(false); return }
    setSubmitted(true); setSubmitting(false)
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center px-6">
        <div className="max-w-md w-full text-center bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-8 shadow-sm">
          <div className="w-16 h-16 bg-emerald-50 dark:bg-emerald-500/15 rounded-full flex items-center justify-center mx-auto mb-6 border border-emerald-200 dark:border-emerald-500/30">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
          </div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">Report submitted</h1>
          <p className="text-gray-600 dark:text-gray-400 mb-8">
            Thanks for taking the time. As a solo developer I read every report and respond to most within 24–48 hours.
          </p>
          <div className="flex items-center justify-center gap-4">
            <Link href="/dashboard" className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-sm transition-colors">
              Back to app
            </Link>
            <button onClick={() => { setSubmitted(false); setTitle(''); setDescription(''); setEmail('') }}
              className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-900 dark:text-gray-100 font-semibold rounded-xl text-sm transition-colors border border-gray-200 dark:border-gray-700">
              Submit another
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 px-6 py-12">
      <div className="max-w-2xl mx-auto">
        <div className="mb-8">
          <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors mb-6">
            <ArrowLeft className="w-4 h-4" /> Back to app
          </Link>
          <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white mb-2">Report an issue</h1>
          <p className="text-gray-600 dark:text-gray-400">
            OutReachAI is built by a solo developer. Your report goes directly to me — no ticket queue, no support bot.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
          <div>
            <label className="block text-sm font-semibold text-gray-700 dark:text-gray-200 mb-3">Type</label>
            <div className="grid grid-cols-3 gap-3">
              {TYPES.map(t => (
                <button key={t.value} type="button" onClick={() => setType(t.value)}
                  className={`flex flex-col items-center gap-2 p-4 rounded-xl border text-center transition-all ${
                    type === t.value
                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-600 dark:border-blue-500 text-blue-700 dark:text-blue-300'
                      : 'bg-gray-50 dark:bg-gray-800/70 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white'
                  }`}>
                  <t.icon className="w-5 h-5" />
                  <span className="text-xs font-semibold">{t.label}</span>
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{TYPES.find(t => t.value === type)?.desc}</p>
          </div>

          <div>
            <label htmlFor="title" className="block text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">
              Title <span className="text-red-500 dark:text-red-400">*</span>
            </label>
            <input id="title" type="text" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)}
              placeholder={type === 'bug' ? 'e.g. Campaign stats page shows 0 for all campaigns' : type === 'feature' ? 'e.g. Add CSV export for campaign stats' : 'e.g. Question about warmup pool'}
              className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all text-sm" />
          </div>

          <div>
            <label htmlFor="description" className="block text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">
              Description <span className="text-red-500 dark:text-red-400">*</span>
            </label>
            <textarea id="description" required rows={6} value={description} onChange={e => setDescription(e.target.value)}
              placeholder={type === 'bug' ? 'Steps to reproduce:\n1. Go to...\n2. Click...\n\nExpected: ...\nActual: ...' : 'Describe what you need and why it would help...'}
              className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all text-sm resize-none" />
          </div>

          <div>
            <label htmlFor="email" className="block text-sm font-semibold text-gray-700 dark:text-gray-200 mb-2">
              Your email <span className="text-gray-500 dark:text-gray-400 font-normal">(optional — for follow-up)</span>
            </label>
            <input id="email" type="email" value={email} onChange={e => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full px-4 py-3 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent transition-all text-sm" />
          </div>

          {error && (
            <div className="flex items-center gap-2 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-xl text-sm">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />{error}
            </div>
          )}

          <button type="submit" disabled={submitting || !title.trim() || !description.trim()}
            className="w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-3.5 rounded-xl transition-colors">
            {submitting ? <span className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full" /> : <Send className="w-4 h-4" />}
            {submitting ? 'Submitting…' : 'Submit report'}
          </button>

          <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
            GitHub is private to prevent abuse — this form goes directly to the developer.
          </p>
        </form>
      </div>
    </div>
  )
}
