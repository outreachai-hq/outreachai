'use client'

import { Suspense, useState, useEffect, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, GitBranch, Users, Rocket, Loader2 } from 'lucide-react'
import { useToast } from '@/components/ToastProvider'

interface SequenceOption {
  id: string
  name: string
  steps?: unknown[]
}

interface LeadListOption {
  id: string
  name: string
  leadCount?: number
}

function NewCampaignForm() {
  const { status } = useSession()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { toast } = useToast()

  const initialSequenceId = searchParams.get('sequenceId') ?? ''
  const initialLeadListId = searchParams.get('leadListId') ?? ''

  const [name, setName] = useState('')
  const [sequenceId, setSequenceId] = useState(initialSequenceId)
  const [leadListId, setLeadListId] = useState(initialLeadListId)
  const [sequences, setSequences] = useState<SequenceOption[]>([])
  const [leadLists, setLeadLists] = useState<LeadListOption[]>([])
  const [loadingOptions, setLoadingOptions] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const nameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  useEffect(() => {
    if (status !== 'authenticated') return
    let cancelled = false

    async function loadOptions() {
      setLoadingOptions(true)
      try {
        const [seqRes, listRes] = await Promise.all([
          fetch('/api/sequences'),
          fetch('/api/lead-lists'),
        ])
        if (!cancelled) {
          if (seqRes.ok) {
            const seqData = await seqRes.json()
            setSequences(Array.isArray(seqData) ? seqData : [])
          }
          if (listRes.ok) {
            const listData = await listRes.json()
            setLeadLists(Array.isArray(listData) ? listData : [])
          }
        }
      } catch {
        if (!cancelled) {
          toast({
            title: 'Could not load sequences or lead lists',
            description: 'You can still create a campaign with a blank sequence and empty lead list.',
            variant: 'error',
          })
        }
      } finally {
        if (!cancelled) {
          setLoadingOptions(false)
          nameInputRef.current?.focus()
        }
      }
    }

    loadOptions()
    return () => {
      cancelled = true
    }
  }, [status, toast])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) {
      setError('Campaign name is required')
      return
    }

    setSubmitting(true)
    setError('')

    try {
      const payload: { name: string; sequenceId?: string; leadListId?: string } = {
        name: name.trim(),
      }
      if (sequenceId) payload.sequenceId = sequenceId
      if (leadListId) payload.leadListId = leadListId

      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        const msg = data.error ?? 'Failed to create campaign'
        setError(msg)
        toast({ title: 'Failed to create campaign', description: msg, variant: 'error' })
        setSubmitting(false)
        return
      }

      const campaign = await res.json()
      toast({
        title: 'Campaign created',
        description: `"${campaign.name}" is ready to configure.`,
        variant: 'success',
      })
      router.push(`/campaigns/${campaign.id}`)
    } catch {
      const msg = 'Network error. Please try again.'
      setError(msg)
      toast({ title: 'Failed to create campaign', description: msg, variant: 'error' })
      setSubmitting(false)
    }
  }

  if (status === 'loading' || status === 'unauthenticated') {
    return (
      <div className="p-8 text-center text-gray-400 text-sm">
        Loading…
      </div>
    )
  }

  const selectedSeq = sequences.find((s) => s.id === sequenceId)
  const selectedList = leadLists.find((l) => l.id === leadListId)

  return (
    <div className="p-4 md:p-8 max-w-2xl mx-auto">
      <div className="mb-6">
        <Link
          href="/campaigns"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 mb-3 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Campaigns
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">New Campaign</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Pair a sequence blueprint with a lead list, or start fresh from scratch.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-6 space-y-5 shadow-sm"
      >
        {/* Campaign name */}
        <div>
          <label
            htmlFor="campaign-name"
            className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
          >
            Campaign name <span className="text-red-500">*</span>
          </label>
          <input
            id="campaign-name"
            ref={nameInputRef}
            type="text"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError('')
            }}
            placeholder={
              selectedSeq
                ? `e.g. ${selectedSeq.name} — Q2`
                : 'e.g. LinkedIn SaaS Outreach - Q2'
            }
            className="w-full px-3.5 py-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
          />
        </div>

        {/* Sequence selector */}
        <div>
          <label
            htmlFor="campaign-sequence"
            className="flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
          >
            <GitBranch className="w-4 h-4 text-blue-600" />
            Sequence
          </label>
          <select
            id="campaign-sequence"
            value={sequenceId}
            onChange={(e) => setSequenceId(e.target.value)}
            disabled={loadingOptions}
            className="w-full px-3.5 py-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent disabled:opacity-60"
          >
            <option value="">Create blank sequence</option>
            {sequences.map((seq) => {
              const stepCount = Array.isArray(seq.steps) ? seq.steps.length : 0
              return (
                <option key={seq.id} value={seq.id}>
                  {seq.name} ({stepCount} step{stepCount !== 1 ? 's' : ''})
                </option>
              )
            })}
          </select>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {selectedSeq
              ? `Will reuse "${selectedSeq.name}" (${Array.isArray(selectedSeq.steps) ? selectedSeq.steps.length : 0} step${Array.isArray(selectedSeq.steps) && selectedSeq.steps.length !== 1 ? 's' : ''}).`
              : 'A new empty sequence will be created and linked to this campaign.'}
          </p>
        </div>

        {/* Lead list selector */}
        <div>
          <label
            htmlFor="campaign-lead-list"
            className="flex items-center gap-1.5 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
          >
            <Users className="w-4 h-4 text-blue-600" />
            Lead list
          </label>
          <select
            id="campaign-lead-list"
            value={leadListId}
            onChange={(e) => setLeadListId(e.target.value)}
            disabled={loadingOptions}
            className="w-full px-3.5 py-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white bg-white dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent disabled:opacity-60"
          >
            <option value="">Create empty lead list</option>
            {leadLists.map((list) => {
              const count = list.leadCount ?? 0
              return (
                <option key={list.id} value={list.id}>
                  {list.name} ({count} lead{count !== 1 ? 's' : ''})
                </option>
              )
            })}
          </select>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {selectedList
              ? `Will target "${selectedList.name}" (${selectedList.leadCount ?? 0} lead${(selectedList.leadCount ?? 0) !== 1 ? 's' : ''}).`
              : 'An empty lead list will be created — you can import CSV or add leads next.'}
          </p>
        </div>

        {error && (
          <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
          <Link
            href="/campaigns"
            className="px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white rounded-lg transition-colors"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Creating…
              </>
            ) : (
              <>
                <Rocket className="w-4 h-4" />
                Create Campaign
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  )
}

export default function NewCampaignPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-center text-gray-400 text-sm">
          Loading…
        </div>
      }
    >
      <NewCampaignForm />
    </Suspense>
  )
}
