'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { HelpPanel } from '@/components/HelpPanel'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Users, Upload, Download, Search, X, Plus, Trash2, Pencil,
  Mail, Phone, ExternalLink, Save,
} from 'lucide-react'
import { AddToPipelineButton } from '@/components/AddToPipelineButton'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useToast } from '@/components/ToastProvider'

interface Contact {
  id: string
  name: string
  email: string | null
  phone?: string | null
  company: string | null
  headline: string | null
  linkedinUrl?: string | null
  notes?: string | null
  status: string
  sentAt: string | null
  customFields?: Record<string, unknown>
}

function getContactPhone(c: Contact): string | null {
  if (c.phone && c.phone.trim()) return c.phone.trim()
  const cfPhone = c.customFields?.phone
  if (typeof cfPhone === 'string' && cfPhone.trim()) return cfPhone.trim()
  return null
}

function normalizeUrl(url: string): string {
  const trimmed = url.trim()
  return trimmed.startsWith('http') ? trimmed : `https://${trimmed}`
}

const STATUS_STYLES: Record<string, string> = {
  sent:     'chip chip-sent',
  followup: 'chip chip-followup',
  replied:  'chip chip-replied',
}

// Proper RFC-4180 CSV parser — handles \r\n, quoted fields, commas inside quotes
function parseCSVLine(line: string): string[] {
  const fields: string[] = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++ }
      else inQ = !inQ
    } else if (ch === ',' && !inQ) {
      fields.push(cur.trim()); cur = ''
    } else {
      cur += ch
    }
  }
  fields.push(cur.trim())
  return fields
}

function parseCSV(text: string): Record<string, string>[] {
  // Strip BOM + normalise all line endings before splitting
  const cleaned = text
    .replace(/^\uFEFF/, '')   // UTF-8 BOM added by Excel
    .replace(/\r\n/g, '\n') // Windows CRLF
    .replace(/\r/g, '\n')    // old Mac CR
    .trim()

  const lines = cleaned.split('\n').filter(l => l.trim())
  if (lines.length < 1) return []
  const headers = parseCSVLine(lines[0]).map(h =>
    h.toLowerCase().replace(/^[\s"']+|[\s"']+$/g, '')
  )
  if (headers.length < 1 || headers.every(h => !h)) return []
  return lines.slice(1).map(line => {
    const vals = parseCSVLine(line)
    return Object.fromEntries(headers.map((h, i) => [h, (vals[i] ?? '').trim()]))
  })
}

const SAMPLE_CSV = `name,email,phone,company,headline,linkedinUrl
Manish Kumar Bansal,manish@groww.in,+91 98100 11223,Groww,Head of Growth & Marketing,https://linkedin.com/in/manish-kumar-bansal
Priya Sharma,priya@physicswallah.com,+91 98100 44556,PhysicsWallah,VP Product,https://linkedin.com/in/priya-sharma-pw`

function normalizeContact(row: Record<string, string>) {
  const name = row.name || [row.firstname || row['first name'] || '', row.lastname || row['last name'] || ''].join(' ').trim()
  return {
    name,
    email: row.email || '',
    phone: row.phone || row.mobile || row.tel || '',
    company: row.company || row.organization || '',
    headline: row.headline || row.title || row.jobtitle || row['job title'] || '',
    linkedinUrl: row.linkedinurl || row['linkedin url'] || row.linkedin || '',
  }
}

export default function ContactsPage() {
  const { status } = useSession()
  const router = useRouter()
  const confirm = useConfirm()
  const { toast } = useToast()
  const [contacts, setContacts] = useState<Contact[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState<{ imported: number; skipped: number } | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  // Add Contact Modal state
  const [showAddModal, setShowAddModal] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addForm, setAddForm] = useState({
    name: '',
    email: '',
    phone: '',
    company: '',
    headline: '',
    linkedinUrl: '',
    status: 'sent',
    notes: '',
  })

  // Contact Detail / Edit Drawer state
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    phone: '',
    company: '',
    headline: '',
    linkedinUrl: '',
    status: 'sent',
    notes: '',
  })

  const load = useCallback(async () => {
    const res = await fetch('/api/contacts')
    if (res.ok) { const d = await res.json(); setContacts(d.contacts ?? []) }
    setLoading(false)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') { router.replace('/login'); return }
    if (status === 'authenticated') load()
  }, [status, router, load])

  const selectedContact = contacts.find((c) => c.id === selectedContactId) ?? null

  function openContactDrawer(c: Contact) {
    setSelectedContactId(c.id)
    setEditForm({
      name: c.name,
      email: c.email ?? '',
      phone: getContactPhone(c) ?? '',
      company: c.company ?? '',
      headline: c.headline ?? '',
      linkedinUrl: c.linkedinUrl ?? '',
      status: c.status || 'sent',
      notes: c.notes ?? '',
    })
  }

  async function handleAddContact(e: React.FormEvent) {
    e.preventDefault()
    if (!addForm.name.trim()) return
    setAdding(true)
    try {
      const cleanPhone = addForm.phone.trim() || null
      const res = await fetch('/api/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: addForm.name.trim(),
          email: addForm.email.trim() || null,
          phone: cleanPhone,
          company: addForm.company.trim() || null,
          headline: addForm.headline.trim() || null,
          linkedinUrl: addForm.linkedinUrl.trim() || null,
          status: addForm.status,
          notes: addForm.notes.trim() || null,
          customFields: cleanPhone ? { phone: cleanPhone } : {},
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast({ title: data.error || 'Failed to add contact', variant: 'error' })
      } else {
        const created: Contact | undefined = data.contact
        if (created) {
          const enrichedCreated: Contact = {
            ...created,
            phone: created.phone ?? cleanPhone,
            customFields: {
              ...(created.customFields ?? {}),
              ...(cleanPhone ? { phone: cleanPhone } : {}),
            },
          }
          setContacts((prev) => [enrichedCreated, ...prev])
        } else {
          load()
        }
        setShowAddModal(false)
        setAddForm({
          name: '', email: '', phone: '', company: '',
          headline: '', linkedinUrl: '', status: 'sent', notes: '',
        })
        toast({ title: 'Contact added', variant: 'success' })
      }
    } catch {
      toast({ title: 'Failed to add contact', variant: 'error' })
    } finally {
      setAdding(false)
    }
  }

  async function handleSaveContact(e: React.FormEvent) {
    e.preventDefault()
    if (!selectedContact || !editForm.name.trim()) return
    setSavingEdit(true)
    try {
      const cleanPhone = editForm.phone.trim() || null
      const updatedCustomFields = {
        ...(selectedContact.customFields ?? {}),
        phone: cleanPhone,
      }
      const payload = {
        id: selectedContact.id,
        name: editForm.name.trim(),
        email: editForm.email.trim() || null,
        phone: cleanPhone,
        company: editForm.company.trim() || null,
        headline: editForm.headline.trim() || null,
        linkedinUrl: editForm.linkedinUrl.trim() || null,
        status: editForm.status,
        notes: editForm.notes.trim() || null,
        customFields: updatedCustomFields,
      }
      const res = await fetch('/api/contacts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        toast({ title: d.error || 'Failed to update contact', variant: 'error' })
      } else {
        setContacts((prev) =>
          prev.map((c) =>
            c.id === selectedContact.id
              ? {
                  ...c,
                  name: payload.name,
                  email: payload.email,
                  phone: cleanPhone,
                  company: payload.company,
                  headline: payload.headline,
                  linkedinUrl: payload.linkedinUrl,
                  status: payload.status,
                  notes: payload.notes,
                  customFields: updatedCustomFields,
                }
              : c
          )
        )
        toast({ title: 'Contact updated', variant: 'success' })
      }
    } catch {
      toast({ title: 'Failed to update contact', variant: 'error' })
    } finally {
      setSavingEdit(false)
    }
  }

  async function handleDeleteContact(c: Contact) {
    const ok = await confirm({
      title: 'Delete contact?',
      description: `Remove ${c.name} from your contacts? This cannot be undone.`,
      confirmLabel: 'Delete',
      variant: 'danger',
    })
    if (!ok) return
    const res = await fetch('/api/contacts', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: c.id }),
    })
    if (res.ok) {
      setContacts((prev) => prev.filter((item) => item.id !== c.id))
      if (selectedContactId === c.id) setSelectedContactId(null)
      toast({ title: 'Contact deleted', variant: 'success' })
    } else {
      toast({ title: 'Failed to delete contact', variant: 'error' })
    }
  }

  async function handleCSV(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setImporting(true); setImportResult(null); setImportError(null)

    try {
      const text = await file.text()
      const parsed = parseCSV(text)

      if (parsed.length === 0) {
        setImportError(`File could not be parsed as CSV. Download the sample CSV to see the expected format.`)
        setImporting(false)
        if (fileRef.current) fileRef.current.value = ''
        return
      }

      const rows = parsed.map(normalizeContact).filter(r => r.name.trim())

      if (rows.length === 0) {
        setImportError(`No rows with a name found. CSV needs a "name" column (or "firstName"/"lastName"). Download the sample to see the format.`)
        setImporting(false)
        if (fileRef.current) fileRef.current.value = ''
        return
      }

      const res = await fetch('/api/contacts/import', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contacts: rows }),
      })
      const data = await res.json()
      if (!res.ok) { setImportError(data.error ?? 'Import failed'); setImporting(false); return }
      setImportResult(data)
      load()
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to read file')
    } finally {
      setImporting(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  function exportCSV() {
    const header = 'Name,Email,Phone,Company,Headline,Status,Sent Date'
    const rows = contacts.map(c =>
      [c.name, c.email ?? '', getContactPhone(c) ?? '', c.company ?? '', c.headline ?? '', c.status, c.sentAt ? new Date(c.sentAt).toLocaleDateString() : ''].map(v => `"${v}"`).join(',')
    )
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'contacts.csv'; a.click()
  }

  const filtered = contacts.filter(c => {
    const q = search.toLowerCase()
    const ph = (getContactPhone(c) ?? '').toLowerCase()
    const matchSearch = !search || c.name.toLowerCase().includes(q) || (c.company ?? '').toLowerCase().includes(q) || (c.email ?? '').toLowerCase().includes(q) || ph.includes(q)
    const matchStatus = filterStatus === 'all' || c.status === filterStatus
    return matchSearch && matchStatus
  })

  if (status === 'loading' || loading) return <div className="p-4 md:p-8 text-center text-gray-400 text-sm">Loading contacts…</div>

  return (
    <div className="p-4 md:p-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Contacts</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{contacts.length} total contacts</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              const a = document.createElement('a')
              a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(SAMPLE_CSV)
              a.download = 'outreachai_sample.csv'
              a.click()
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            <Download className="w-4 h-4" /> Sample CSV
          </button>
          {contacts.length > 0 && (
            <button onClick={exportCSV} className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700 rounded-lg px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors">
              <Download className="w-4 h-4" /> Export CSV
            </button>
          )}
          <label className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 border border-blue-200 bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800 dark:hover:bg-blue-900/50 rounded-lg px-3 py-2 transition-colors cursor-pointer">
            <Upload className="w-4 h-4" /> {importing ? 'Importing…' : 'Import CSV'}
            <input ref={fileRef} type="file" accept=".csv,.txt" className="hidden" onChange={handleCSV} />
          </label>
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-3.5 py-2 transition-colors"
          >
            <Plus className="w-4 h-4" /> Add Contact
          </button>
        </div>
      </div>

      {importResult && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 mb-4 flex items-center justify-between gap-3">
          <span className="text-sm text-emerald-700 dark:text-emerald-300 font-medium">✅ Imported {importResult.imported} contacts{importResult.skipped > 0 ? `, ${importResult.skipped} skipped` : ''}</span>
          <button onClick={() => setImportResult(null)} className="flex-shrink-0"><X className="w-4 h-4 text-emerald-500" /></button>
        </div>
      )}

      {importError && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl p-4 mb-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="text-sm text-red-700 dark:text-red-300 font-medium block">❌ Import failed</span>
            <span className="text-xs text-red-600 dark:text-red-400">{importError}</span>
          </div>
          <button onClick={() => setImportError(null)} className="flex-shrink-0"><X className="w-4 h-4 text-red-400" /></button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[160px] sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input type="text" placeholder="Search by name, email, phone or company…" value={search} onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:border-gray-700 dark:text-white" />
        </div>
        <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
          className="w-full sm:w-auto text-sm border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-600 dark:bg-gray-800 dark:border-gray-700 dark:text-white">
          <option value="all">All statuses</option>
          <option value="sent">Messaged</option>
          <option value="followup">Follow-up</option>
          <option value="replied">Replied</option>
        </select>
        <div className="text-xs text-gray-400 dark:text-gray-500">{filtered.length} shown</div>
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-4 text-center">
            <Users className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {contacts.length === 0 ? 'No contacts yet. Add a contact, import a CSV, or use the Chrome extension.' : 'No contacts match your filter.'}
            </p>
            {contacts.length === 0 && (
              <button
                type="button"
                onClick={() => setShowAddModal(true)}
                className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg px-4 py-2 transition-colors"
              >
                <Plus className="w-4 h-4" /> Add your first contact
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
                  {['Name', 'Contact Info', 'Company', 'Status', 'Sent date', 'Actions'].map(h => (
                    <th key={h} className="text-left px-4 sm:px-6 py-3 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
                {filtered.map(c => {
                  const phone = getContactPhone(c)
                  return (
                    <tr key={c.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/60 transition-colors">
                      <td className="px-4 sm:px-6 py-4">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openContactDrawer(c)}
                            className="font-medium text-gray-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 text-left"
                          >
                            {c.name}
                          </button>
                          {c.linkedinUrl && (
                            <a
                              href={normalizeUrl(c.linkedinUrl)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 dark:text-blue-400 hover:text-blue-700 flex-shrink-0"
                              title="LinkedIn Profile"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        {c.headline && <p className="text-xs text-gray-400 mt-0.5 truncate max-w-[200px]">{c.headline}</p>}
                      </td>
                      <td className="px-4 sm:px-6 py-4 text-gray-600 dark:text-gray-400 text-sm">
                        <div className="space-y-1">
                          {c.email ? (
                            <a
                              href={`mailto:${c.email}`}
                              className="inline-flex items-center gap-1.5 text-xs hover:text-blue-600 dark:hover:text-blue-400 hover:underline break-all"
                            >
                              <Mail className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
                              {c.email}
                            </a>
                          ) : null}
                          {phone ? (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <a
                                href={`tel:${phone}`}
                                className="inline-flex items-center gap-1 font-mono text-xs hover:text-blue-600 dark:hover:text-blue-400 hover:underline whitespace-nowrap"
                              >
                                <Phone className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" />
                                {phone}
                              </a>
                              <Link
                                href={`/calls?phone=${encodeURIComponent(phone)}&name=${encodeURIComponent(c.name)}`}
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                              >
                                Call
                              </Link>
                            </div>
                          ) : null}
                          {!c.email && !phone && <span className="text-gray-400">—</span>}
                        </div>
                      </td>
                      <td className="px-4 sm:px-6 py-4 text-gray-600 dark:text-gray-400">{c.company ?? '—'}</td>
                      <td className="px-4 sm:px-6 py-4">
                        <span className={STATUS_STYLES[c.status] ?? 'chip chip-pending'}>
                          {c.status}
                        </span>
                      </td>
                      <td className="px-4 sm:px-6 py-4 text-gray-500 dark:text-gray-400 whitespace-nowrap">
                        {c.sentAt ? new Date(c.sentAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                      </td>
                      <td className="px-4 sm:px-6 py-4">
                        <div className="flex items-center gap-1.5">
                          <AddToPipelineButton contactId={c.id} contactName={c.name} />
                          <button
                            type="button"
                            onClick={() => openContactDrawer(c)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                            title="View / Edit contact"
                            aria-label={`Edit ${c.name}`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteContact(c)}
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            title="Delete contact"
                            aria-label={`Delete ${c.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* + Add Contact Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-2xl w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-bold text-gray-900 dark:text-white">Add Contact</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddContact} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">
                  Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={addForm.name}
                  onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Full name"
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Email</label>
                  <input
                    type="email"
                    value={addForm.email}
                    onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="name@company.com"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Phone</label>
                  <input
                    type="text"
                    value={addForm.phone}
                    onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+1 415 555 0100"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Company</label>
                  <input
                    type="text"
                    value={addForm.company}
                    onChange={(e) => setAddForm((f) => ({ ...f, company: e.target.value }))}
                    placeholder="Acme Corp"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Status</label>
                  <select
                    value={addForm.status}
                    onChange={(e) => setAddForm((f) => ({ ...f, status: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="sent">Messaged (sent)</option>
                    <option value="followup">Follow-up</option>
                    <option value="replied">Replied</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Headline / Role</label>
                <input
                  type="text"
                  value={addForm.headline}
                  onChange={(e) => setAddForm((f) => ({ ...f, headline: e.target.value }))}
                  placeholder="VP of Sales"
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">LinkedIn URL</label>
                <input
                  type="text"
                  value={addForm.linkedinUrl}
                  onChange={(e) => setAddForm((f) => ({ ...f, linkedinUrl: e.target.value }))}
                  placeholder="https://linkedin.com/in/…"
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={addForm.notes}
                  onChange={(e) => setAddForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Optional context or notes…"
                  className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adding || !addForm.name.trim()}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg"
                >
                  {adding ? 'Adding…' : 'Save Contact'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Contact Detail / Edit Slide-Over Drawer */}
      {selectedContact && (
        <div className="fixed inset-0 z-50 flex">
          <div className="flex-1 bg-black/30 backdrop-blur-xs" onClick={() => setSelectedContactId(null)} />
          <aside className="w-full sm:max-w-md bg-white dark:bg-gray-900 border-l border-gray-200 dark:border-gray-800 flex flex-col shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-gray-900 dark:text-white truncate">{selectedContact.name}</h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                  {selectedContact.headline || selectedContact.company || 'Contact details'}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleDeleteContact(selectedContact)}
                  className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors"
                  title="Delete contact"
                  aria-label="Delete contact"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedContactId(null)}
                  className="p-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Quick contact actions */}
              <div className="flex flex-wrap items-center gap-2">
                {selectedContact.email && (
                  <a
                    href={`mailto:${selectedContact.email}`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
                  >
                    <Mail className="w-3.5 h-3.5 text-emerald-500" />
                    Email
                  </a>
                )}
                {getContactPhone(selectedContact) && (
                  <>
                    <a
                      href={`tel:${getContactPhone(selectedContact)}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800"
                    >
                      <Phone className="w-3.5 h-3.5 text-blue-500" />
                      Dial
                    </a>
                    <Link
                      href={`/calls?phone=${encodeURIComponent(getContactPhone(selectedContact) || '')}&name=${encodeURIComponent(selectedContact.name)}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
                    >
                      Log Call
                    </Link>
                  </>
                )}
                {selectedContact.linkedinUrl && (
                  <a
                    href={normalizeUrl(selectedContact.linkedinUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-200 dark:border-gray-700 text-blue-600 dark:text-blue-400 hover:bg-gray-50 dark:hover:bg-gray-800"
                  >
                    LinkedIn <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <AddToPipelineButton contactId={selectedContact.id} contactName={selectedContact.name} />
              </div>

              <form onSubmit={handleSaveContact} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Name</label>
                  <input
                    type="text"
                    required
                    value={editForm.name}
                    onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Status</label>
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="sent">Messaged (sent)</option>
                    <option value="followup">Follow-up</option>
                    <option value="replied">Replied</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Email</label>
                  <input
                    type="email"
                    value={editForm.email}
                    onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="name@company.com"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Phone</label>
                  <input
                    type="text"
                    value={editForm.phone}
                    onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="+1 415 555 0100"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Company</label>
                  <input
                    type="text"
                    value={editForm.company}
                    onChange={(e) => setEditForm((f) => ({ ...f, company: e.target.value }))}
                    placeholder="Company name"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Headline / Role</label>
                  <input
                    type="text"
                    value={editForm.headline}
                    onChange={(e) => setEditForm((f) => ({ ...f, headline: e.target.value }))}
                    placeholder="Job title"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">LinkedIn URL</label>
                  <input
                    type="text"
                    value={editForm.linkedinUrl}
                    onChange={(e) => setEditForm((f) => ({ ...f, linkedinUrl: e.target.value }))}
                    placeholder="https://linkedin.com/in/…"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Notes</label>
                  <textarea
                    rows={3}
                    value={editForm.notes}
                    onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
                    placeholder="Add notes…"
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600 resize-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingEdit || !editForm.name.trim()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Save className="w-4 h-4" />
                  {savingEdit ? 'Saving…' : 'Save Changes'}
                </button>
              </form>
            </div>
          </aside>
        </div>
      )}
      <HelpPanel
        title='Contacts'
        description='Everyone who has interacted with your outreach. Track message status, import via CSV, and manage your contact database.'
        sections={[
        { title: 'Contacts vs Leads', content: "Contacts are individuals you've connected with or messaged. Leads are contacts in a Lead List who are being worked through a campaign. Every lead can become a contact; not every contact is a lead.", example: 'You import 500 people from LinkedIn → they become leads in a Lead List. You run a campaign → those who reply become active contacts you track in the Inbox.' },
        { title: 'Importing contacts', content: 'Click Import → upload a CSV with columns: name, email, company, headline, linkedinUrl. Headers are auto-mapped (email, company, organization, headline, title, jobtitle all supported).', example: 'Download LinkedIn Sales Navigator search results as CSV → import into Contacts → assign to a Lead List → add Lead List to a campaign.', tip: 'Clean your CSV before importing: remove duplicates, fill in name at minimum. Campaigns skip leads with no name.' },
        { title: 'Message status', content: 'Sent = outreach message delivered. Follow-up = a follow-up step was sent. Replied = lead has replied to any step.', example: 'Status "Replied" means stop the sequence — this person is in conversation. Move them to Inbox and respond personally.' },
        { title: 'Enriching contacts', content: 'Click the enrich icon on a contact to auto-fill their email, phone, or company data using Apollo or Hunter (configured in Settings → Enrichment Keys).', example: "You have Anjali's LinkedIn URL but no email → Enrich → Apollo finds her work email → now she can receive email steps.", tip: 'Enrichment uses your own Apollo/Hunter API quota. Free plans have 50 enrichments/month.' },
        ]}
      />
    </div>
  )
}
