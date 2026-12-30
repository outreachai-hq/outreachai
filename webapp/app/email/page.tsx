'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Upload, FileSpreadsheet, Mail, MessageCircle, Send, Download, X, CheckCircle2, AlertCircle, RefreshCw, Loader2,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Input, Textarea, Select } from '@/components/ui/Input'
import { useToast } from '@/components/ToastProvider'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { cn } from '@/lib/cn'
import { track } from '@/lib/analytics'
import { extractContacts, parseCsv, previewMessage, type ImportResult } from '@/lib/contactImport'
import { StepCard, SendHistory, SAMPLE_CSV, type BulkEmailJobItem, type WaBroadcastItem, type SendRow } from './components'

interface EmailAccount { id: string; name: string; email: string; isDefault?: boolean }
interface EmailMessage { id: string; to: string; subject: string; status: string; sentAt: string }
interface WaPhone { wa_state?: string; org_phone?: string | null }

type Field = 'subject' | 'emailBody' | 'waBody'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_EMAILS_PER_SEND = 1000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export default function BulkMailPage() {
  const { status } = useSession()
  const router = useRouter()
  const { toast } = useToast()
  const confirm = useConfirm()

  // Step 1 — contacts
  const [fileName, setFileName] = useState<string | null>(null)
  const [imported, setImported] = useState<ImportResult | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [parsing, setParsing] = useState(false)
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Step 2 — channels
  const [accounts, setAccounts] = useState<EmailAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [waConnected, setWaConnected] = useState<boolean | null>(null)
  const [wantEmail, setWantEmail] = useState(false)
  const [wantWa, setWantWa] = useState(false)
  const [waDailyCap, setWaDailyCap] = useState(50)

  // Step 3 — message
  const [subject, setSubject] = useState('')
  const [emailBody, setEmailBody] = useState('')
  const [waBody, setWaBody] = useState('')
  const [sameMessage, setSameMessage] = useState(true)
  const lastField = useRef<Field>('emailBody')
  const subjectRef = useRef<HTMLInputElement>(null)
  const emailBodyRef = useRef<HTMLTextAreaElement>(null)
  const waBodyRef = useRef<HTMLTextAreaElement>(null)

  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)

  // History
  const [emailJobs, setEmailJobs] = useState<BulkEmailJobItem[]>([])
  const [broadcasts, setBroadcasts] = useState<WaBroadcastItem[]>([])
  const [messages, setMessages] = useState<EmailMessage[]>([])
  const [historyError, setHistoryError] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const historyRef = useRef<HTMLDivElement>(null)

  const loadEmailJobs = useCallback(async (): Promise<BulkEmailJobItem[] | null> => {
    const res = await fetch('/api/bulk-email', { cache: 'no-store' }).catch(() => null)
    if (!res?.ok) return null
    const d = await res.json()
    setEmailJobs(d.jobs ?? [])
    return d.jobs ?? []
  }, [])

  const loadBroadcasts = useCallback(async () => {
    const res = await fetch('/api/v2/wa/api/broadcasts', { cache: 'no-store' }).catch(() => null)
    if (!res?.ok) return
    const d = await res.json().catch(() => null)
    if (Array.isArray(d?.data)) setBroadcasts(d.data)
  }, [])

  const loadHistory = useCallback(async () => {
    const [jobs] = await Promise.all([
      loadEmailJobs(),
      loadBroadcasts(),
      fetch('/api/email/messages')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setMessages(d.messages ?? []))
        .catch(() => {}),
    ])
    setHistoryError(jobs === null)
  }, [loadEmailJobs, loadBroadcasts])

  const loadChannels = useCallback(async () => {
    const [accRes, waRes] = await Promise.all([
      fetch('/api/email-accounts').catch(() => null),
      fetch('/api/settings/whatsapp/phone').catch(() => null),
    ])
    if (accRes?.ok) {
      const d = await accRes.json()
      const list: EmailAccount[] = d.accounts ?? []
      setAccounts(list)
      setAccountId((cur) => cur || list.find((a) => a.isDefault)?.id || list[0]?.id || '')
    }
    if (waRes?.ok) {
      const phones: WaPhone[] = await waRes.json().catch(() => [])
      setWaConnected(Array.isArray(phones) && phones.some((p) => p.wa_state === 'CONNECTED'))
    } else {
      setWaConnected(false)
    }
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') { router.replace('/login'); return }
    if (status !== 'authenticated') return
    const t = setTimeout(() => { loadChannels(); loadHistory() }, 0)
    return () => clearTimeout(t)
  }, [status, router, loadChannels, loadHistory])

  // While a send is running, keep the progress bars moving.
  const anyActive = emailJobs.some((j) => j.status === 'sending') || broadcasts.some((b) => b.status === 'active')
  useEffect(() => {
    if (!anyActive) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') { loadEmailJobs(); loadBroadcasts() }
    }, 5000)
    return () => clearInterval(id)
  }, [anyActive, loadEmailJobs, loadBroadcasts])

  // The open tab drives email sending; the cron continues (slower) once it is closed.
  const emailSending = emailJobs.some((j) => j.status === 'sending')
  useEffect(() => {
    if (!emailSending) return
    let cancelled = false
    ;(async () => {
      while (!cancelled) {
        if (document.visibilityState !== 'visible') { await sleep(3000); continue }
        const res = await fetch('/api/bulk-email/tick', { method: 'POST' }).catch(() => null)
        if (cancelled) break
        const jobs = await loadEmailJobs()
        if (jobs && !jobs.some((j) => j.status === 'sending')) break
        if (!res?.ok) await sleep(5000)
      }
    })()
    return () => { cancelled = true }
  }, [emailSending, loadEmailJobs])

  // ── Step 1: reading the file ──────────────────────────────────────────────
  function applyImport(result: ImportResult, name: string) {
    if (result.contacts.length === 0) {
      setImported(null)
      setFileName(null)
      setImportError('We could not find any email addresses or phone numbers in this file. Check that it has an Email or Phone column.')
      return
    }
    setImportError(null)
    setImported(result)
    setFileName(name)
    setWantEmail(result.emailCount > 0)
    setWantWa(result.phoneCount > 0)
  }

  async function handleFile(file: File) {
    setImportError(null)
    if (file.size > MAX_FILE_BYTES) { setImportError('This file is too big. Please use a file under 5 MB.'); return }
    const name = file.name.toLowerCase()
    if (name.endsWith('.xls')) {
      setImportError('Old Excel files (.xls) are not supported. In Excel, choose File → Save As → "Excel Workbook (.xlsx)" or "CSV", then upload again.')
      return
    }
    setParsing(true)
    try {
      if (name.endsWith('.xlsx')) {
        const { readSheet } = await import('read-excel-file/browser')
        const rows = await readSheet(file, { parseNumber: (s: string) => s })
        applyImport(extractContacts(rows), file.name)
      } else {
        applyImport(extractContacts(parseCsv(await file.text())), file.name)
      }
    } catch {
      setImportError('We could not read this file. Please upload an Excel (.xlsx) or CSV file.')
    } finally {
      setParsing(false)
    }
  }

  function handlePasteDone() {
    if (!pasteText.trim()) return
    applyImport(extractContacts(parseCsv(pasteText)), 'Pasted contacts')
    setPasteMode(false)
  }

  function clearContacts() {
    setImported(null)
    setFileName(null)
    setImportError(null)
    setPasteText('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function downloadSample() {
    const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'contacts-sample.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  // ── Step 3: personalisation chips ─────────────────────────────────────────
  const setters: Record<Field, (fn: (v: string) => string) => void> = {
    subject: (fn) => setSubject(fn),
    emailBody: (fn) => setEmailBody(fn),
    waBody: (fn) => setWaBody(fn),
  }

  function insertToken(token: string) {
    const field = lastField.current
    const el = field === 'subject' ? subjectRef.current : field === 'emailBody' ? emailBodyRef.current : waBodyRef.current
    const start = el?.selectionStart ?? null
    const end = el?.selectionEnd ?? null
    setters[field]((v) => (start === null || end === null ? v + token : v.slice(0, start) + token + v.slice(end)))
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      const pos = (start ?? el.value.length) + token.length
      el.setSelectionRange(pos, pos)
    })
  }

  // ── Sending ───────────────────────────────────────────────────────────────
  const contacts = imported?.contacts ?? []
  // A ticked channel only counts when it can actually send.
  const useEmail = wantEmail && accounts.length > 0 && (!imported || imported.emailCount > 0)
  const useWa = wantWa && waConnected === true && (!imported || imported.phoneCount > 0)
  const emailContacts = contacts.filter((c) => c.email)
  const phoneContacts = contacts.filter((c) => c.phone)
  const showWaField = useWa && !(useEmail && sameMessage)
  const waMessage = useEmail && sameMessage ? emailBody : waBody
  const sample = contacts[0] ?? null

  const problems: string[] = []
  if (!imported) problems.push('Upload your contacts (step 1).')
  if (imported && !useEmail && !useWa) problems.push('Choose Email, WhatsApp, or both (step 2).')
  if (useEmail && !accountId) problems.push('Choose the email address to send from.')
  if (useEmail && !subject.trim()) problems.push('Add an email subject.')
  if (useEmail && !emailBody.trim()) problems.push('Write your email message.')
  if (useWa && !waMessage.trim()) problems.push('Write your WhatsApp message.')
  if (useEmail && emailContacts.length > MAX_EMAILS_PER_SEND) {
    problems.push(`Your file has ${emailContacts.length} emails. You can send up to ${MAX_EMAILS_PER_SEND} at a time — split the file into smaller ones.`)
  }

  const sendLabel = imported
    ? [
        useEmail ? `${emailContacts.length} email${emailContacts.length === 1 ? '' : 's'}` : null,
        useWa ? `${phoneContacts.length} WhatsApp number${phoneContacts.length === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' and ')
    : ''

  async function handleSend() {
    if (problems.length > 0) return
    const ok = await confirm({
      title: 'Ready to send?',
      description: `This will send your message to ${sendLabel}. You can pause it any time from "Your sends".`,
      confirmLabel: 'Yes, send now',
    })
    if (!ok) return

    setSending(true)
    setSendError(null)
    const name = fileName && fileName !== 'Pasted contacts' ? fileName.replace(/\.[^.]+$/, '') : `Bulk send ${new Date().toLocaleDateString('en-IN')}`
    const failures: string[] = []
    const started: string[] = []

    try {
      if (useEmail) {
        const res = await fetch('/api/bulk-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            emailAccountId: accountId,
            name,
            subject,
            body: emailBody,
            recipients: emailContacts.map((c) => ({ email: c.email, firstName: c.firstName, lastName: c.lastName, company: c.company })),
          }),
        }).catch(() => null)
        const d = await res?.json().catch(() => ({}))
        if (res?.ok) {
          const recipients = d.job?.totalCount ?? emailContacts.length
          started.push(`${recipients} emails`)
          void track('Bulk Send Started', { channel: 'email', recipients })
        }
        else failures.push(`Email: ${d?.error ?? 'could not start. Check your connection and try again.'}`)
      }

      if (useWa) {
        const res = await fetch('/api/v2/wa/api/broadcasts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            templateBody: waMessage,
            manualPhones: phoneContacts.map((c) => ({
              phone: c.phone,
              firstName: c.firstName ?? undefined,
              lastName: c.lastName ?? undefined,
              company: c.company ?? undefined,
            })),
            dailyCap: waDailyCap,
            minJitterSec: 20,
            maxJitterSec: 45,
          }),
        }).catch(() => null)
        const d = await res?.json().catch(() => ({}))
        if (res?.ok && d?.success !== false) {
          const recipients = d?.data?.totalRecipients ?? phoneContacts.length
          started.push(`${recipients} WhatsApp messages`)
          void track('Bulk Send Started', { channel: 'whatsapp', recipients })
        }
        else failures.push(`WhatsApp: ${d?.message ?? 'could not start. Check your connection and try again.'}`)
      }
    } finally {
      setSending(false)
    }

    if (started.length > 0) {
      toast({ title: 'Sending started', description: `${started.join(' and ')} are on their way.`, variant: 'success' })
      await loadHistory()
      historyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
    if (failures.length > 0) {
      setSendError(failures.join(' '))
      return
    }
    clearContacts()
    setSubject('')
    setEmailBody('')
    setWaBody('')
  }

  // ── History actions ───────────────────────────────────────────────────────
  async function runAction(row: SendRow, action: 'pause' | 'resume' | 'delete') {
    if (action === 'delete') {
      const ok = await confirm({
        title: 'Delete this send?',
        description: 'It will be removed from the list and anything not sent yet will be cancelled.',
        confirmLabel: 'Delete',
        variant: 'danger',
      })
      if (!ok) return
    }
    const key = `${row.kind}_${row.job.id}`
    setBusyId(key)
    const url = row.kind === 'email'
      ? `/api/bulk-email/${encodeURIComponent(row.job.id)}`
      : `/api/v2/wa/api/broadcasts/${encodeURIComponent(row.job.id)}`
    const res = await fetch(url, action === 'delete'
      ? { method: 'DELETE' }
      : { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) },
    ).catch(() => null)
    setBusyId(null)
    if (!res?.ok) {
      toast({ title: 'That did not work', description: 'Please try again in a moment.', variant: 'error' })
      return
    }
    await Promise.all([loadEmailJobs(), loadBroadcasts()])
  }

  const rows: SendRow[] = [
    ...emailJobs.map((job) => ({ kind: 'email' as const, job })),
    ...broadcasts.map((job) => ({ kind: 'whatsapp' as const, job })),
  ].sort((a, b) => +new Date(b.job.createdAt) - +new Date(a.job.createdAt))

  return (
    <div className="p-4 md:p-8 max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Bulk Mail &amp; Messages</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Send one message to many people by email and WhatsApp. Upload your contact list, write your message, press send.
        </p>
      </div>

      <div className="space-y-4">
        {/* ── Step 1 ── */}
        <StepCard
          step={1}
          done={Boolean(imported)}
          title="Upload your contacts"
          hint="An Excel or CSV file with your contacts' emails and/or phone numbers. Names and companies are optional."
        >
          {imported ? (
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-800/50 rounded-xl px-4 py-3">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300 truncate">{fileName}</p>
                  <p className="text-sm text-emerald-700 dark:text-emerald-400">
                    {imported.contacts.length} contacts found · {imported.emailCount} emails · {imported.phoneCount} phone numbers
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={clearContacts}>
                  <X className="w-3.5 h-3.5" /> Use a different file
                </Button>
              </div>
              {imported.skippedRows > 0 && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                  {imported.skippedRows} row{imported.skippedRows === 1 ? '' : 's'} had no email or phone number (or were repeated) and will be left out.
                </p>
              )}
              <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 dark:bg-gray-800 text-xs text-gray-500 dark:text-gray-400">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">Name</th>
                      <th className="text-left font-medium px-3 py-2">Email</th>
                      <th className="text-left font-medium px-3 py-2">Phone</th>
                      <th className="text-left font-medium px-3 py-2">Company</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {imported.contacts.slice(0, 5).map((c, i) => (
                      <tr key={i} className="text-gray-700 dark:text-gray-300">
                        <td className="px-3 py-2 whitespace-nowrap">{[c.firstName, c.lastName].filter(Boolean).join(' ') || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{c.email ?? '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{c.phone ?? '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{c.company ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {imported.contacts.length > 5 && (
                  <p className="px-3 py-2 text-xs text-gray-400 border-t border-gray-100 dark:border-gray-800">
                    …and {imported.contacts.length - 5} more
                  </p>
                )}
              </div>
            </div>
          ) : pasteMode ? (
            <div>
              <Textarea
                rows={6}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={'One contact per line, for example:\nRahul Sharma, rahul@example.com, +919876543210\npriya@example.com\n+919812345678'}
              />
              <div className="flex gap-2 mt-3">
                <Button onClick={handlePasteDone} disabled={!pasteText.trim()}>Use these contacts</Button>
                <Button variant="secondary" onClick={() => setPasteMode(false)}>Back to file upload</Button>
              </div>
            </div>
          ) : (
            <div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOver(false)
                  const f = e.dataTransfer.files?.[0]
                  if (f) handleFile(f)
                }}
                className={cn(
                  'w-full border-2 border-dashed rounded-xl px-6 py-10 text-center transition-colors',
                  dragOver
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-900/30'
                    : 'border-gray-300 dark:border-gray-700 hover:border-blue-600 hover:bg-gray-50 dark:hover:bg-gray-800/50',
                )}
              >
                {parsing ? (
                  <Loader2 className="w-8 h-8 text-blue-600 mx-auto mb-2 animate-spin" />
                ) : (
                  <Upload className="w-8 h-8 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
                )}
                <p className="text-sm font-semibold text-gray-900 dark:text-white">
                  {parsing ? 'Reading your file…' : 'Click to choose a file, or drag it here'}
                </p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Excel (.xlsx), CSV or text file · up to 5 MB</p>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f) }}
              />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-sm">
                <button type="button" onClick={downloadSample} className="inline-flex items-center gap-1.5 text-blue-600 dark:text-blue-400 hover:underline">
                  <Download className="w-4 h-4" /> Download a sample file
                </button>
                <button type="button" onClick={() => setPasteMode(true)} className="text-blue-600 dark:text-blue-400 hover:underline">
                  Or paste contacts instead
                </button>
              </div>
            </div>
          )}
          {importError && (
            <p className="mt-3 flex items-start gap-2 text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800/50 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {importError}
            </p>
          )}
        </StepCard>

        {/* ── Step 2 ── */}
        <StepCard step={2} done={Boolean(imported) && (useEmail || useWa)} title="Choose how to send" hint="Pick one or both.">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ChannelCard
              icon={<Mail className="w-5 h-5 text-blue-600 dark:text-blue-400" />}
              title="Email"
              count={imported ? `${imported.emailCount} people` : null}
              selected={wantEmail}
              disabledReason={
                accounts.length === 0 ? (
                  <>No email account connected yet. <Link href="/settings#email-accounts" className="underline font-medium">Connect one in Settings</Link>.</>
                ) : imported && imported.emailCount === 0 ? 'Your file has no email addresses.' : null
              }
              onToggle={() => setWantEmail((v) => !v)}
            >
              {accounts.length > 0 && (
                <label className="block mt-3">
                  <span className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Send from</span>
                  <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} onClick={(e) => e.stopPropagation()}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} &lt;{a.email}&gt;</option>)}
                  </Select>
                </label>
              )}
            </ChannelCard>

            <ChannelCard
              icon={<MessageCircle className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />}
              title="WhatsApp"
              count={imported ? `${imported.phoneCount} people` : null}
              selected={wantWa}
              disabledReason={
                waConnected === false ? (
                  <>WhatsApp is not connected. <Link href="/whatsapp" className="underline font-medium">Connect it by scanning a QR code</Link>.</>
                ) : imported && imported.phoneCount === 0 ? 'Your file has no phone numbers.' : null
              }
              onToggle={() => setWantWa((v) => !v)}
            >
              {waConnected && (
                <>
                  <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> WhatsApp connected
                  </p>
                  <label className="block mt-3">
                    <span className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Messages per day</span>
                    <Select value={waDailyCap} onChange={(e) => setWaDailyCap(Number(e.target.value))} onClick={(e) => e.stopPropagation()}>
                      <option value={50}>50 a day — safest (recommended)</option>
                      <option value={100}>100 a day</option>
                      <option value={200}>200 a day — higher risk of being blocked</option>
                    </Select>
                  </label>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5">Numbers without a country code get your own country&apos;s code.</p>
                </>
              )}
            </ChannelCard>
          </div>
        </StepCard>

        {/* ── Step 3 ── */}
        <StepCard step={3} title="Write your message" hint="Add a name or company and it changes for every person automatically.">
          {!useEmail && !useWa ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">Choose Email or WhatsApp above first.</p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-gray-500 dark:text-gray-400">Personalise:</span>
                <Button variant="secondary" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => insertToken('{{firstName}}')}>+ First name</Button>
                <Button variant="secondary" size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => insertToken('{{company}}')}>+ Company</Button>
                <span className="text-xs text-gray-400">If a name is missing we write &quot;there&quot; (e.g. &quot;Hi there&quot;).</span>
              </div>

              {useEmail && (
                <>
                  <label className="block">
                    <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email subject</span>
                    <Input
                      ref={subjectRef}
                      value={subject}
                      maxLength={300}
                      onFocus={() => { lastField.current = 'subject' }}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Quick question, {{firstName}}"
                    />
                  </label>
                  <label className="block">
                    <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      {useWa && sameMessage ? 'Message (email and WhatsApp)' : 'Email message'}
                    </span>
                    <Textarea
                      ref={emailBodyRef}
                      rows={7}
                      value={emailBody}
                      onFocus={() => { lastField.current = 'emailBody' }}
                      onChange={(e) => setEmailBody(e.target.value)}
                      placeholder={'Hi {{firstName}},\n\nI wanted to reach out about…\n\nThanks,\nYour name'}
                    />
                  </label>
                  {useWa && (
                    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input type="checkbox" checked={sameMessage} onChange={(e) => setSameMessage(e.target.checked)} className="w-4 h-4 rounded accent-blue-600" />
                      Send the same message on WhatsApp
                    </label>
                  )}
                </>
              )}

              {showWaField && (
                <label className="block">
                  <span className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">WhatsApp message</span>
                  <Textarea
                    ref={waBodyRef}
                    rows={5}
                    value={waBody}
                    onFocus={() => { lastField.current = 'waBody' }}
                    onChange={(e) => setWaBody(e.target.value)}
                    placeholder={'Hi {{firstName}}! 👋\n\nJust wanted to share…'}
                  />
                </label>
              )}

              {(subject || emailBody || waMessage) && (
                <div className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50 p-4">
                  <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2">
                    Preview{sample ? ` — how ${sample.firstName || sample.email || sample.phone} will see it` : ''}
                  </p>
                  {useEmail && (
                    <div className="mb-3">
                      <Badge variant="blue">Email</Badge>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white mt-1.5">{previewMessage(subject, sample) || '(no subject)'}</p>
                      <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap mt-1">{previewMessage(emailBody, sample)}</p>
                    </div>
                  )}
                  {useWa && waMessage && (
                    <div>
                      <Badge variant="green">WhatsApp</Badge>
                      <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap mt-1.5">{previewMessage(waMessage, sample)}</p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </StepCard>

        {/* ── Send ── */}
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
          {problems.length > 0 && imported && (
            <ul className="mb-3 space-y-1 text-sm text-gray-600 dark:text-gray-400">
              {problems.map((p) => <li key={p}>• {p}</li>)}
            </ul>
          )}
          <Button size="lg" className="w-full sm:w-auto" disabled={problems.length > 0 || sending} onClick={handleSend}>
            {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {sending ? 'Starting…' : sendLabel ? `Send to ${sendLabel}` : 'Send'}
          </Button>
          {sendError && (
            <p className="mt-3 flex items-start gap-2 text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800/50 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {sendError}
            </p>
          )}
        </div>

        {/* ── History ── */}
        <div ref={historyRef} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 scroll-mt-4">
          <div className="px-4 sm:px-6 py-4 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Your sends</h2>
              {emailSending && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Emails go out one every few seconds. Keep this page open for the fastest sending — if you close it, sending continues in the background, more slowly.
                </p>
              )}
            </div>
            <Button variant="ghost" size="sm" onClick={loadHistory}>
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </Button>
          </div>
          {historyError && (
            <p className="mx-4 sm:mx-6 mt-4 text-sm text-red-700 dark:text-red-400">Could not load your sends. Press Refresh to try again.</p>
          )}
          <SendHistory
            rows={rows}
            busyId={busyId}
            onPause={(r) => runAction(r, 'pause')}
            onResume={(r) => runAction(r, 'resume')}
            onDelete={(r) => runAction(r, 'delete')}
          />
        </div>

        {messages.length > 0 && (
          <details className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700">
            <summary className="px-4 sm:px-6 py-4 text-sm font-semibold text-gray-900 dark:text-white cursor-pointer">
              Every email sent from your account ({messages.length})
            </summary>
            <ul className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800">
              {messages.map((m) => (
                <li key={m.id} className="flex items-center gap-3 px-4 sm:px-6 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-gray-900 dark:text-white truncate">{m.subject}</p>
                    <p className="text-xs text-gray-400 truncate">To: {m.to}</p>
                  </div>
                  <Badge variant={m.status === 'replied' ? 'purple' : m.status === 'opened' ? 'green' : m.status === 'bounced' ? 'red' : 'blue'}>
                    {m.status}
                  </Badge>
                  <span className="text-xs text-gray-400 whitespace-nowrap">
                    {new Date(m.sentAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  )
}

function ChannelCard({
  icon,
  title,
  count,
  selected,
  disabledReason,
  onToggle,
  children,
}: {
  icon: React.ReactNode
  title: string
  count: string | null
  selected: boolean
  disabledReason: React.ReactNode | null
  onToggle: () => void
  children?: React.ReactNode
}) {
  const disabled = Boolean(disabledReason)
  return (
    <div
      className={cn(
        'rounded-xl border-2 p-4 transition-colors',
        disabled
          ? 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/40'
          : selected
            ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-900/20'
            : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600',
      )}
    >
      <label className={cn('flex items-center gap-3', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
        <input
          type="checkbox"
          checked={selected && !disabled}
          disabled={disabled}
          onChange={onToggle}
          className="w-5 h-5 rounded accent-blue-600"
        />
        {icon}
        <span className="text-sm font-semibold text-gray-900 dark:text-white">{title}</span>
        {count && <span className="ml-auto text-xs text-gray-500 dark:text-gray-400">{count}</span>}
      </label>
      {disabledReason ? (
        <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">{disabledReason}</p>
      ) : (
        children
      )}
    </div>
  )
}
