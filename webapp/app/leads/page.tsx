'use client'

import { useState, useEffect, useCallback } from 'react'
import { HelpPanel } from '@/components/HelpPanel'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, Users, X, Check, Trash2, UserSearch, Search, Download, Loader2 } from 'lucide-react'
import { downloadLeadListCsv } from '@/lib/downloadLeadListCsv'
import { useToast } from '@/components/ToastProvider'
import { useConfirm } from '@/components/ConfirmDialogProvider'

interface LeadList {
  id: string
  name: string
  leadCount: number
  createdAt: string
}

export default function LeadsPage() {
  const { data: session, status } = useSession()
  const router = useRouter()
  const { toast } = useToast()
  const confirm = useConfirm()
  const [lists, setLists] = useState<LeadList[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [formName, setFormName] = useState('')
  const [saving, setSaving] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const handleDownloadCsv = async (listId: string) => {
    setDownloadingId(listId)
    try {
      await downloadLeadListCsv(listId)
      toast({ title: 'CSV downloaded', variant: 'success' })
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : 'Download failed', variant: 'error' })
    } finally {
      setDownloadingId(null)
    }
  }

  const fetchLists = useCallback(async () => {
    setLoading(true)
    const res = await fetch('/api/lead-lists')
    if (res.ok) setLists(await res.json())
    setLoading(false)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    if (status === 'authenticated') {
      const t = setTimeout(() => fetchLists(), 0)
      return () => clearTimeout(t)
    }
  }, [status, fetchLists, router])

  async function createList(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const res = await fetch('/api/lead-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: formName }),
    })
    if (res.ok) {
      setShowForm(false)
      setFormName('')
      fetchLists()
    }
    setSaving(false)
  }

  async function deleteList(id: string) {
    const ok = await confirm({
      title: 'Delete lead list?',
      description: 'This deletes the list and all its leads. This cannot be undone.',
      confirmLabel: 'Delete',
      variant: 'danger',
    })
    if (!ok) return
    const res = await fetch(`/api/lead-lists/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setLists((prev) => prev.filter((l) => l.id !== id))
      toast({ title: 'Lead list deleted', variant: 'success' })
    } else {
      toast({ title: 'Failed to delete lead list', variant: 'error' })
    }
  }

  const filteredLists = lists.filter((l) =>
    l.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  )

  if (status === 'loading' || loading) {
    return <div className="p-4 md:p-8 text-center text-gray-400 text-sm">Loading lead lists…</div>
  }

  return (
    <div className="p-4 md:p-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 sm:mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Lead Lists</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Manage your prospect lists for campaigns.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/leads/linkedin-finder"
            className="inline-flex items-center gap-2 bg-green-600 hover:bg-green-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            <UserSearch className="w-4 h-4" />
            LinkedIn Finder
          </Link>
          <button
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            New List
          </button>
        </div>
      </div>

      {/* New List inline form */}
      {showForm && (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-blue-200 dark:border-blue-800 shadow-sm p-4 sm:p-5 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">New Lead List</h2>
            <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
              <X className="w-4 h-4" />
            </button>
          </div>
          <form onSubmit={createList} className="flex flex-col sm:flex-row sm:items-center gap-3">
            <input
              type="text"
              required
              autoFocus
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. SaaS Founders Batch 1"
              className="w-full sm:flex-1 px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:border-gray-700 dark:text-white"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              <Check className="w-4 h-4" />
              {saving ? 'Creating…' : 'Create'}
            </button>
          </form>
        </div>
      )}

      {/* Search filter */}
      {lists.length > 0 && (
        <div className="relative mb-5 w-full sm:max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search lead lists by name…"
            className="w-full pl-9 pr-8 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Lists grid */}
      {lists.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 py-16 px-6 text-center">
          <Users className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
          <p className="text-base font-semibold text-gray-900 dark:text-white">No lead lists yet</p>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-sm mx-auto">
            Create a list to organize imported CSVs or prospects discovered with LinkedIn Finder.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              + Create your first list
            </button>
            <Link
              href="/leads/linkedin-finder"
              className="inline-flex items-center gap-2 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              <UserSearch className="w-4 h-4 text-green-600 dark:text-green-400" />
              Find leads on LinkedIn →
            </Link>
          </div>
        </div>
      ) : filteredLists.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 py-12 px-6 text-center">
          <Search className="w-8 h-8 text-gray-300 dark:text-gray-600 mx-auto mb-2.5" />
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300">No lead lists match &ldquo;{searchQuery}&rdquo;</p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="mt-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
          >
            Clear search
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredLists.map((l) => (
            <div key={l.id} className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5 hover:shadow-sm transition-shadow">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="w-4 h-4 text-blue-600 flex-shrink-0" />
                  <h3 className="text-sm font-semibold text-gray-900 dark:text-white truncate">{l.name}</h3>
                </div>
                <div className="flex items-center gap-0.5 flex-shrink-0">
                {l.leadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv(l.id)}
                    disabled={downloadingId === l.id}
                    className="p-1.5 text-gray-400 dark:text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:text-blue-400 dark:hover:bg-blue-900/30 rounded-lg transition-colors disabled:opacity-60"
                    title="Download CSV"
                    aria-label={`Download ${l.name} as CSV`}
                  >
                    {downloadingId === l.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => deleteList(l.id)}
                  className="p-1.5 text-gray-300 dark:text-gray-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors flex-shrink-0"
                  title="Delete list"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
                </div>
              </div>

              <div className="flex items-center gap-4 mb-4">
                <div>
                  <p className="text-2xl font-bold text-gray-900 dark:text-white">{l.leadCount}</p>
                  <p className="text-xs text-gray-400">leads</p>
                </div>
              </div>

              <p className="text-xs text-gray-400 mb-4">
                Created {new Date(l.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
              </p>

              <div className="flex items-center gap-2 pt-3 border-t border-gray-100 dark:border-gray-800">
                <Link
                  href={`/leads/${l.id}`}
                  className="flex-1 text-center text-xs font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white border border-gray-200 dark:border-gray-700 rounded-lg py-1.5 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                >
                  View Leads
                </Link>
                <Link
                  href={`/leads/${l.id}/import`}
                  className="flex-1 text-center text-xs font-medium bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 dark:text-blue-300 dark:border-blue-800 rounded-lg py-1.5 transition-colors"
                >
                  Import CSV
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
      <HelpPanel
        title='Lead Lists'
        description='Organised groups of leads that are assigned to campaigns. Think of them as the "audience" for each campaign.'
        sections={[
        { title: 'What is a Lead List?', content: 'A lead list is a named group of people who will receive a specific campaign. One lead list can be reused across multiple campaigns, but is usually paired 1:1.', example: '"SaaS Founders India Q3" lead list → 300 people → assigned to "SaaS Founders Outreach" campaign.', tip: 'Keep lists focused and named clearly. "Founders Q3" is better than "List 1".' },
        { title: 'Importing leads', content: 'Click + New List → import CSV or use the Chrome Extension. CSV columns: firstName, lastName, linkedinUrl, email, company, phone.', example: 'Search "VP Sales India" on LinkedIn → use the Chrome Extension to scrape the profiles → they land in a new Lead List automatically.', tip: 'Always import a small test batch (20-30 leads) first to verify message quality before running at full scale.' },
        { title: 'Lead status in a campaign', content: 'Pending = waiting to be contacted. In Progress = mid-sequence. Replied = replied to a step. Completed = all steps done. Bounced = email invalid.', example: '500 leads imported. 200 In Progress (actively receiving steps). 45 Replied (in conversation in Inbox). 255 Pending (not yet reached).', tip: 'Check Bounced leads — a high bounce rate means your lead source has bad data.' },
        { title: 'Deduplication', content: 'OutreachAI skips leads whose email is on the unsubscribe list or who are already in an active campaign. This prevents messaging someone twice.', example: 'Rajesh is already in "Campaign A". You add him to "Campaign B". He is automatically skipped in Campaign B.' },
        ]}
      />
    </div>
  )
}
