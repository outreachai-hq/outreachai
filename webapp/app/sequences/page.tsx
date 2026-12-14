'use client'

import { useState, useEffect, useCallback } from 'react'
import { HelpPanel } from '@/components/HelpPanel'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Plus, GitBranch, Trash2, X, Check, ToggleLeft, ToggleRight, Pencil, Rocket, ExternalLink, Phone } from 'lucide-react'
import { useConfirm } from '@/components/ConfirmDialogProvider'
import { useToast } from '@/components/ToastProvider'

interface SequenceStep {
  day?: number
  templateId?: string
  templateName?: string
  type?: string
  waitDays?: number
  name?: string
  subject?: string
  message?: string
  title?: string
  notes?: string
  on?: string
  windowDays?: number
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<p[^>]*>/gi, '')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

interface FormStep {
  day: number
  templateId: string
  templateName: string
}

interface Sequence {
  id: string
  name: string
  steps: SequenceStep[]
  active: boolean
  createdAt: string
}

interface Template {
  id: string
  name: string
  subject?: string | null
  message?: string
}

const STEP_TYPE_LABELS: Record<string, string> = {
  email: 'Email',
  visit_profile: 'Visit profile',
  connection_request: 'Connection request',
  chat_message: 'LinkedIn message',
  whatsapp_message: 'WhatsApp message',
  call_task: 'Call task',
  wait: 'Wait',
  wait_until_accepted: 'Wait until accepted',
  condition: 'Condition',
}

function formatStepSummary(step: SequenceStep, index: number): { badge: string; label: string } {
  if (step.type) {
    const typeLabel = STEP_TYPE_LABELS[step.type] ?? step.type.replace(/_/g, ' ')
    if (step.type === 'wait') {
      const days = step.waitDays ?? 1
      return {
        badge: `Wait ${days}d`,
        label: `Wait ${days} day${days !== 1 ? 's' : ''}`,
      }
    }
    if (step.type === 'wait_until_accepted') {
      return {
        badge: 'Wait',
        label: 'Wait until invite accepted',
      }
    }
    if (step.type === 'call_task') {
      const badge =
        typeof step.waitDays === 'number' && step.waitDays > 0
          ? `Call +${step.waitDays}d`
          : 'Call'
      const detail = step.title || step.name
      const label = detail && detail !== typeLabel ? `${typeLabel}: ${detail}` : typeLabel
      return { badge, label }
    }
    if (step.type === 'condition') {
      const badge =
        typeof step.waitDays === 'number' && step.waitDays > 0
          ? `+${step.waitDays}d`
          : 'If/Else'
      const label = step.on ? `Condition: if ${step.on.replace(/_/g, ' ')}` : typeLabel
      return { badge, label }
    }
    const badge =
      typeof step.waitDays === 'number' && step.waitDays > 0
        ? `+${step.waitDays}d`
        : `Step ${index + 1}`
    const detail = step.name || step.subject
    const label = detail && detail !== typeLabel ? `${typeLabel}: ${detail}` : typeLabel
    return { badge, label }
  }

  return {
    badge: `Day ${step.day ?? index + 1}`,
    label: step.templateName || 'Unknown template',
  }
}

export default function SequencesPage() {
  const { status } = useSession()
  const router = useRouter()
  const confirm = useConfirm()
  const { toast } = useToast()

  const [sequences, setSequences] = useState<Sequence[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [formName, setFormName] = useState('')
  const [steps, setSteps] = useState<FormStep[]>([
    { day: 1, templateId: '', templateName: '' },
  ])
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const fetchData = useCallback(async () => {
    setLoading(true)
    const [seqRes, tmplRes] = await Promise.all([
      fetch('/api/sequences'),
      fetch('/api/templates'),
    ])
    if (seqRes.ok) setSequences(await seqRes.json())
    if (tmplRes.ok) setTemplates(await tmplRes.json())
    setLoading(false)
  }, [])

  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login')
    if (status === 'authenticated') {
      const t = setTimeout(() => fetchData(), 0)
      return () => clearTimeout(t)
    }
  }, [status, router, fetchData])

  function addStep() {
    const lastDay = steps[steps.length - 1]?.day ?? 0
    setSteps([...steps, { day: lastDay + 3, templateId: '', templateName: '' }])
  }

  function removeStep(index: number) {
    setSteps(steps.filter((_, i) => i !== index))
  }

  function updateStep(index: number, field: 'day' | 'templateId', value: string | number) {
    setSteps((prev) =>
      prev.map((s, i) => {
        if (i !== index) return s
        if (field === 'templateId') {
          const tmpl = templates.find((t) => t.id === value)
          return { ...s, templateId: value as string, templateName: tmpl?.name ?? '' }
        }
        return { ...s, day: Number(value) }
      })
    )
  }

  function cancelForm() {
    setShowForm(false)
    setFormName('')
    setSteps([{ day: 1, templateId: '', templateName: '' }])
    setFormError(null)
  }

  async function saveSequence(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setFormError(null)

    try {
      const payloadSteps = steps.map((s, idx) => {
        const tmpl = templates.find((t) => t.id === s.templateId)
        const prevDay = idx === 0 ? 1 : steps[idx - 1].day
        const waitDays = idx === 0 ? Math.max(0, s.day - 1) : Math.max(0, s.day - prevDay)
        const plainMessage = tmpl?.message ? htmlToPlainText(tmpl.message) : ''
        return {
          type: 'email',
          name: tmpl?.name || s.templateName || `Step ${idx + 1}`,
          subject: tmpl?.subject || tmpl?.name || `Follow-up ${idx + 1}`,
          message: plainMessage || tmpl?.name || 'Hi {{firstName}},',
          waitDays,
        }
      })

      const res = await fetch('/api/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: formName, steps: payloadSteps, active: false }),
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        const errMsg = data.error ?? 'Failed to create sequence. Please try again.'
        setFormError(errMsg)
        toast({ title: 'Failed to create sequence', description: errMsg, variant: 'error' })
        return
      }

      toast({ title: 'Sequence created', description: `"${formName}" is ready to use in campaigns.`, variant: 'success' })
      cancelForm()
      fetchData()
    } catch {
      const errMsg = 'Network error. Please check your connection and try again.'
      setFormError(errMsg)
      toast({ title: 'Network error', description: errMsg, variant: 'error' })
    } finally {
      setSaving(false)
    }
  }

  async function deleteSequence(seq: Sequence) {
    const ok = await confirm({
      title: 'Delete sequence?',
      description: `Are you sure you want to delete "${seq.name}"? This action cannot be undone.`,
      confirmLabel: 'Delete sequence',
      variant: 'danger',
    })
    if (!ok) return

    setDeletingId(seq.id)
    try {
      const res = await fetch(`/api/sequences?id=${seq.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        toast({
          title: 'Failed to delete sequence',
          description: data.error ?? 'Could not delete sequence. It may be used by an existing campaign.',
          variant: 'error',
        })
        return
      }
      setSequences((prev) => prev.filter((s) => s.id !== seq.id))
      toast({
        title: 'Sequence deleted',
        description: `"${seq.name}" was removed.`,
        variant: 'success',
      })
    } catch {
      toast({
        title: 'Network error',
        description: 'Could not delete sequence. Please try again.',
        variant: 'error',
      })
    } finally {
      setDeletingId(null)
    }
  }

  async function toggleActive(seq: Sequence) {
    const res = await fetch('/api/sequences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: seq.id, active: !seq.active }),
    })
    if (res.ok) {
      setSequences((prev) => prev.map((s) => (s.id === seq.id ? { ...s, active: !s.active } : s)))
      toast({
        title: !seq.active ? 'Sequence activated' : 'Sequence deactivated',
        variant: 'success',
      })
    } else {
      toast({ title: 'Failed to update sequence', variant: 'error' })
    }
  }

  if (status === 'loading' || status === 'unauthenticated') {
    return <div className="p-8 text-center text-gray-400 text-sm">Loading sequences…</div>
  }

  return (
    <div className="p-4 md:p-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 md:mb-8">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Sequences</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Reusable multi-step outreach blueprints — launch any sequence as a campaign.
          </p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          New Sequence
        </button>
      </div>

      {/* New Sequence Form */}
      {showForm && (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-blue-200 shadow-sm p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">New Sequence</h2>
            <button onClick={cancelForm} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300">
              <X className="w-4 h-4" />
            </button>
          </div>
          <form onSubmit={saveSequence} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">Sequence name</label>
              <input
                type="text"
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. SaaS founders outreach"
                className="w-full px-3 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:border-gray-700 dark:text-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Steps</label>
                <Link
                  href="/templates"
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Manage templates
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
              {templates.length === 0 && (
                <div className="mb-3 px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2 flex-wrap">
                  <span>You don&apos;t have any message templates yet. Create one first to attach to sequence steps.</span>
                  <Link
                    href="/templates"
                    className="font-semibold text-amber-900 dark:text-amber-200 underline hover:no-underline whitespace-nowrap"
                  >
                    Create templates →
                  </Link>
                </div>
              )}
              <div className="space-y-3">
                {steps.map((step, i) => (
                  <div key={i} className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs text-gray-400 dark:text-gray-500 w-5">Day</span>
                      <input
                        type="number"
                        min={1}
                        required
                        value={step.day}
                        onChange={(e) => updateStep(i, 'day', e.target.value)}
                        className="w-16 px-2 py-2 border border-gray-300 rounded-lg text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:border-gray-700 dark:text-white"
                      />
                    </div>
                    <select
                      required
                      value={step.templateId}
                      onChange={(e) => updateStep(i, 'templateId', e.target.value)}
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent dark:bg-gray-800 dark:border-gray-700 dark:text-white"
                    >
                      <option value="">
                        {templates.length === 0 ? 'No templates available — create one in Templates' : 'Select template…'}
                      </option>
                      {templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                    {steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeStep(i)}
                        className="p-1.5 text-gray-400 hover:text-red-500 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={addStep}
                className="mt-3 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-700 font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add step
              </button>
            </div>

            {formError && (
              <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>
            )}
            <div className="flex gap-3 justify-end">
              <button
                type="button"
                onClick={cancelForm}
                className="px-4 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                <Check className="w-4 h-4" />
                {saving ? 'Saving…' : 'Create Sequence'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sequences list */}
      {loading ? (
        <div className="text-center py-16 text-gray-400 text-sm">Loading sequences…</div>
      ) : sequences.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 py-16 text-center">
          <GitBranch className="w-10 h-10 text-gray-300 mx-auto mb-3" />
          <p className="text-sm text-gray-500 dark:text-gray-400">No sequences yet.</p>
          <p className="text-xs text-gray-400 mt-1">Create a sequence to automate your follow-ups.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sequences.map((seq) => {
            const seqSteps = Array.isArray(seq.steps) ? seq.steps : []
            return (
              <div
                key={seq.id}
                className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-5 hover:shadow-sm transition-shadow flex flex-col"
              >
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2 min-w-0">
                    <GitBranch className="w-4 h-4 text-blue-600 flex-shrink-0" />
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white truncate">{seq.name}</h3>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      onClick={() => toggleActive(seq)}
                      className={`transition-colors ${seq.active ? 'text-blue-600' : 'text-gray-300 hover:text-gray-400'}`}
                      title={seq.active ? 'Deactivate' : 'Activate'}
                    >
                      {seq.active ? (
                        <ToggleRight className="w-5 h-5" />
                      ) : (
                        <ToggleLeft className="w-5 h-5" />
                      )}
                    </button>
                    <button
                      onClick={() => deleteSequence(seq)}
                      disabled={deletingId === seq.id}
                      className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                      title={deletingId === seq.id ? 'Deleting…' : 'Delete'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mb-3 flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                      seq.active
                        ? 'bg-green-50 dark:bg-green-950/50 text-green-700 dark:text-green-300'
                        : 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400'
                    }`}
                  >
                    {seq.active ? 'Active' : 'Inactive'}
                  </span>
                  {seqSteps.some((s) => s.type === 'call_task') && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800">
                      <Phone className="w-3 h-3" />
                      Call
                    </span>
                  )}
                </div>

                <div className="space-y-2 flex-1">
                  {seqSteps.length === 0 ? (
                    <p className="text-xs text-gray-400 dark:text-gray-500 italic py-2">
                      No steps configured yet.
                    </p>
                  ) : (
                    seqSteps.map((step, i) => {
                      const summary = formatStepSummary(step, i)
                      return (
                        <div
                          key={i}
                          className="flex items-center gap-3 text-xs text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-800 rounded-lg px-3 py-2"
                        >
                          <span className="font-semibold text-blue-600 dark:text-blue-400 min-w-[3.5rem] flex-shrink-0">
                            {summary.badge}
                          </span>
                          <span className="truncate">{summary.label}</span>
                        </div>
                      )
                    })
                  )}
                </div>

                <p className="text-xs text-gray-400 dark:text-gray-500 mt-3">
                  {seqSteps.length} step{seqSteps.length !== 1 ? 's' : ''}
                  {' · '}
                  {new Date(seq.createdAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </p>

                <div className="mt-4 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between gap-2 flex-wrap">
                  <Link
                    href={`/sequences/${seq.id}`}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 px-3 py-1.5 rounded-lg transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    View / Edit
                  </Link>
                  <Link
                    href={`/campaigns/new?sequenceId=${seq.id}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 px-3 py-1.5 rounded-lg transition-colors"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Launch as Campaign →
                  </Link>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <HelpPanel
        title='Sequences'
        description='A sequence is a multi-step outreach script — the messages and timing used across campaigns.'
        sections={[
        { title: 'What is a sequence?', content: "A sequence defines WHAT to send and WHEN. It's a reusable script: step 1 on day 1 (LinkedIn invite), step 2 on day 3 (LinkedIn message), step 3 on day 7 (email).", example: '"Cold Outreach v1" sequence: Day 1 → connection request. Day 3 → "Hi {{firstName}}, noticed your work at {{company}}...". Day 7 → email follow-up.', tip: 'Build one great sequence and reuse it across many campaigns rather than recreating messages each time.' },
        { title: 'Adding steps', content: 'Click into a sequence → Add Step → choose the type: LinkedIn connection, LinkedIn message, email, or wait. Set the delay between steps and write the message.', example: 'Step 1: Connect (no message). Step 2: Wait 2 days. Step 3: Chat message "Hi {{firstName}}...". Step 4: Wait 5 days. Step 5: Email "Following up on my LinkedIn message..."', tip: 'Keep LinkedIn messages under 300 characters — longer messages feel like spam and get lower acceptance rates.' },
        { title: 'Variables (personalisation)', content: 'Use {{firstName}}, {{company}}, {{headline}}, {{aiOpener}} in your messages. These are replaced with real lead data when the step executes.', example: '"Hi {{firstName}}, I noticed you\'re the {{headline}} at {{company}} — we help teams like yours 3x reply rates." becomes "Hi Anjali, I noticed you\'re the VP Sales at Meesho — we help teams like yours 3x reply rates."', tip: '{{aiOpener}} uses AI to write a unique opening line for each lead based on their LinkedIn profile.' },
        { title: 'A/B testing steps', content: 'Enable A/B on any email step to test two subject lines. OutreachAI splits your leads 50/50 and shows which version gets more opens.', example: 'Subject A: "Quick question about {{company}}" vs Subject B: "How {{company}} could improve reply rates" — after 100 sends, Subject A wins 34% open rate vs 21%.' },
        ]}
      />
    </div>
  )
}
