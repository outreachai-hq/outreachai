'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, RefreshCw, Search, ShieldAlert, ShieldCheck, Lock, Unlock } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { useToast } from '@/components/ToastProvider'
import { useConfirm } from '@/components/ConfirmDialogProvider'

interface Gate {
  lockdown: boolean
  gateEpoch: number | null
}
interface AccessUser {
  id: string
  email: string
  name: string | null
  accessGrantedAt: string | null
  isOwner: boolean
  allowed: boolean
}

export default function AdminAccessPage() {
  const { toast } = useToast()
  const confirm = useConfirm()
  const [gate, setGate] = useState<Gate | null>(null)
  const [configured, setConfigured] = useState(true)
  const [users, setUsers] = useState<AccessUser[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300)
    return () => clearTimeout(t)
  }, [query])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ users: '1' })
      if (debounced) params.set('q', debounced)
      const res = await fetch(`/api/admin/access?${params}`)
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Failed (${res.status})`)
      const data = await res.json()
      setGate(data.gate)
      setConfigured(data.configured)
      setUsers(data.users ?? [])
    } catch (e) {
      toast({ title: 'Could not load access controls', description: e instanceof Error ? e.message : '', variant: 'error' })
    } finally {
      setLoading(false)
    }
  }, [debounced, toast])

  useEffect(() => {
    void load()
  }, [load])

  async function act(action: 'revoke_all' | 'unlock' | 'grant', userId?: string) {
    setBusy(userId ?? action)
    try {
      const res = await fetch('/api/admin/access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, userId }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Failed (${res.status})`)
      if (action === 'revoke_all')
        toast({ title: 'All users signed out', description: 'No one can sign in until you grant them access.', variant: 'success' })
      if (action === 'unlock')
        toast({ title: 'App re-opened', description: 'Everyone can sign in again.', variant: 'success' })
      if (action === 'grant') toast({ title: 'Access granted', description: 'They can sign in again now.', variant: 'success' })
      await load()
    } catch (e) {
      toast({ title: 'Action failed', description: e instanceof Error ? e.message : '', variant: 'error' })
    } finally {
      setBusy(null)
    }
  }

  async function onRevokeAll() {
    const ok = await confirm({
      title: 'Sign everyone out and lock the app?',
      description:
        'Every signed-in user is logged out immediately and no one — except you — can sign back in until you grant them access. You are never locked out.',
      confirmLabel: 'Revoke all & lock',
      variant: 'danger',
    })
    if (ok) void act('revoke_all')
  }

  const locked = Boolean(gate?.lockdown)

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
      <PageHeader title="Access control" subtitle="Owner-only. Sign everyone out and gate who can sign back in." />

      {!configured && (
        <Card className="p-4 border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800/50">
          <div className="flex items-start gap-2 text-sm text-amber-800 dark:text-amber-300">
            <ShieldAlert className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <p>
              The kill-switch is dormant because <code className="font-mono">SUPER_ADMIN_EMAIL</code> isn&apos;t set.
              Add your email to that environment variable to arm it. Until then, actions here have no effect.
            </p>
          </div>
        </Card>
      )}

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {locked ? (
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-red-100 dark:bg-red-950/50">
                <Lock className="w-5 h-5 text-red-600 dark:text-red-400" />
              </span>
            ) : (
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950/50">
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </span>
            )}
            <div>
              <div className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                {locked ? 'Locked down' : 'Open'}
                <Badge color={locked ? 'red' : 'green'}>{locked ? 'Lockdown ON' : 'Normal'}</Badge>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {gate?.gateEpoch
                  ? `Last revoke: ${new Date(gate.gateEpoch).toLocaleString()}`
                  : 'No global revoke has been issued yet.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {locked && (
              <Button variant="secondary" onClick={() => void act('unlock')} disabled={busy === 'unlock'}>
                {busy === 'unlock' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
                Re-open to everyone
              </Button>
            )}
            <Button variant="danger" onClick={onRevokeAll} disabled={busy === 'revoke_all'}>
              {busy === 'revoke_all' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldAlert className="w-4 h-4" />}
              Revoke all & lock
            </Button>
          </div>
        </div>
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-bold text-gray-900 dark:text-white">Users</h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <Input
                placeholder="Search email or name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-8 h-9 w-56"
              />
            </div>
            <Button variant="ghost" onClick={() => void load()} aria-label="Refresh">
              <RefreshCw className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-gray-400">
            <Loader2 className="w-5 h-5 animate-spin mx-auto" />
          </div>
        ) : users.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">No users found.</p>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-800">
            {users.map((u) => (
              <div key={u.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-900 dark:text-white truncate flex items-center gap-2">
                    {u.name || u.email}
                    {u.isOwner && <Badge color="purple">Owner</Badge>}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 truncate">{u.email}</div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {u.isOwner ? (
                    <Badge color="purple">Always allowed</Badge>
                  ) : u.allowed ? (
                    <Badge color="green">Can sign in</Badge>
                  ) : (
                    <Badge color="red">Locked out</Badge>
                  )}
                  {!u.isOwner && locked && !u.allowed && (
                    <Button size="sm" onClick={() => void act('grant', u.id)} disabled={busy === u.id}>
                      {busy === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Grant'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
