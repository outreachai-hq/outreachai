'use client'

import Link from 'next/link'
import { useEffect, useState, useRef } from 'react'
import {
  MessageSquare, ChevronDown, Building2, User, Menu, Search, Plus,
  Bell, ExternalLink, Megaphone, Users, GitBranch, TrendingUp,
} from 'lucide-react'

interface Tab {
  label: string
  href: string
  disabled?: boolean
  showBadge?: boolean
}

const TABS: Tab[] = [
  { label: 'AI Agent', href: '/agent' },
  { label: 'Hot Leads', href: '/hot-leads', showBadge: true },
  { label: 'Billing & Plans', href: '/billing' },
]

interface WorkspaceEntry {
  id: string
  name: string
  role: string
}

interface Notification {
  id: string
  type: 'followup' | 'reply'
  title: string
  body: string
  href: string
  at: string | null
}

interface TopBarProps {
  activePath: string
  onMenuClick?: () => void
  onSearchClick?: () => void
}

function QuickCreateMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const items = [
    { href: '/campaigns/new', label: 'New Campaign', icon: Megaphone },
    { href: '/leads', label: 'New Lead List', icon: Users },
    { href: '/sequences', label: 'New Sequence', icon: GitBranch },
    { href: '/pipeline', label: 'New Deal', icon: TrendingUp },
  ]

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center justify-center gap-1 min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors"
        title="Quick create"
        aria-label="Quick create"
      >
        <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
        <span className="hidden sm:inline">Create</span>
        <ChevronDown className="hidden sm:inline-block w-3 h-3 opacity-80" />
      </button>

      {open && (
        <div className="absolute top-full right-0 mt-1.5 w-48 max-w-[calc(100vw-1rem)] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl z-50 overflow-hidden py-1">
          {items.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
            >
              <Icon className="w-4 h-4 text-gray-400" />
              <span>{label}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

function TopBarNotifications() {
  const [open, setOpen] = useState(false)
  const [notifs, setNotifs] = useState<Notification[]>([])
  const [unread, setUnread] = useState(0)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetch('/api/notifications')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return
        setNotifs(d.notifications ?? [])
        setUnread(d.unreadCount ?? 0)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        title="Notifications"
        aria-label="Notifications"
        className="relative flex items-center justify-center min-w-[36px] min-h-[36px] w-9 h-9 sm:w-8 sm:h-8 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100 transition-colors"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 min-w-[15px] h-[15px] px-0.5 bg-rose-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute top-full right-0 mt-1.5 w-80 max-w-[calc(100vw-2rem)] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-900 dark:text-gray-100">
              Notifications
            </span>
            {unread > 0 && (
              <span className="text-xs bg-rose-50 dark:bg-rose-900/30 text-rose-600 dark:text-rose-400 px-2 py-0.5 rounded-full font-medium">
                {unread} new
              </span>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {notifs.length === 0 ? (
              <div className="p-6 text-center text-sm text-gray-400">
                All caught up!
              </div>
            ) : (
              notifs.map((n) => (
                <a
                  key={n.id}
                  href={n.href}
                  target={n.href.startsWith('http') ? '_blank' : undefined}
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className="flex items-start gap-3 px-4 py-3 hover:bg-gray-50 dark:hover:bg-gray-800 border-b border-gray-50 dark:border-gray-800 last:border-0 transition-colors"
                >
                  <span className="text-base flex-shrink-0 mt-0.5">
                    {n.type === 'followup' ? '⏰' : '💬'}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                      {n.title}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                      {n.body}
                    </p>
                  </div>
                  {n.href.startsWith('http') && (
                    <ExternalLink className="w-3 h-3 text-gray-300 flex-shrink-0 mt-1" />
                  )}
                </a>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function WorkspaceSwitcher() {
  const [open, setOpen] = useState(false)
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceEntry | null>(null)
  const [workspaces, setWorkspaces] = useState<WorkspaceEntry[]>([])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    Promise.all([
      fetch('/api/settings/profile').then((r) => (r.ok ? r.json() : null)),
      fetch('/api/workspaces').then((r) => (r.ok ? r.json() : null)),
    ])
      .then(([profile, data]) => {
        if (!data) return
        const all: WorkspaceEntry[] = [
          ...(data.owned ?? []).map((w: WorkspaceEntry) => ({ ...w, role: 'owner' })),
          ...(data.member ?? []),
        ]
        setWorkspaces(all)
        if (profile?.workspaceId) {
          const found = all.find((w) => w.id === profile.workspaceId)
          setActiveWorkspace(found ?? null)
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  async function switchTo(id: string | 'personal') {
    await fetch(`/api/workspaces/${id}/switch`, { method: 'POST' })
    if (id === 'personal') {
      setActiveWorkspace(null)
    } else {
      const found = workspaces.find((w) => w.id === id) ?? null
      setActiveWorkspace(found)
    }
    setOpen(false)
    window.location.reload()
  }

  return (
    <div ref={ref} className="relative flex-shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        title={activeWorkspace?.name ?? 'Personal workspace'}
        aria-label={`Switch workspace (${activeWorkspace?.name ?? 'Personal'})`}
        className="flex items-center justify-center gap-1 sm:gap-1.5 min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors border border-gray-200 dark:border-gray-700"
      >
        {activeWorkspace ? <Building2 className="w-3.5 h-3.5 flex-shrink-0" /> : <User className="w-3.5 h-3.5 flex-shrink-0" />}
        <span className="hidden sm:inline max-w-[110px] truncate">{activeWorkspace?.name ?? 'Personal'}</span>
        <ChevronDown className="w-3 h-3 text-gray-400 flex-shrink-0" />
      </button>

      {open && (
        <div className="absolute top-full right-0 mt-1.5 w-52 max-w-[calc(100vw-1rem)] bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl z-50 overflow-hidden py-1">
          <button
            onClick={() => switchTo('personal')}
            className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${!activeWorkspace ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-gray-700 dark:text-gray-300'}`}
          >
            <User className="w-4 h-4 flex-shrink-0" />
            <span className="truncate">Personal</span>
          </button>
          {workspaces.length > 0 && <div className="h-px bg-gray-100 dark:bg-gray-800 my-1" />}
          {workspaces.map((ws) => (
            <button
              key={ws.id}
              onClick={() => switchTo(ws.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors ${activeWorkspace?.id === ws.id ? 'font-semibold text-blue-600 dark:text-blue-400' : 'text-gray-700 dark:text-gray-300'}`}
            >
              <Building2 className="w-4 h-4 flex-shrink-0" />
              <span className="flex-1 truncate text-left">{ws.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function TopBar({ activePath, onMenuClick, onSearchClick }: TopBarProps) {
  const [hotLeadsCount, setHotLeadsCount] = useState<number>(0)

  useEffect(() => {
    fetch('/api/dashboard/stats')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.hotLeadsCount != null) {
          setHotLeadsCount(data.hotLeadsCount)
        }
      })
      .catch(() => {})
  }, [])

  return (
    <header className="h-11 w-full max-w-full flex items-center gap-1 sm:gap-1.5 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-950 px-2 sm:px-4 flex-shrink-0 sticky top-0 z-20">
      <button
        onClick={onMenuClick}
        className="md:hidden flex-shrink-0 flex items-center justify-center min-h-[36px] min-w-[36px] p-1.5 -ml-0.5 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        title="Open menu"
        aria-label="Open menu"
      >
        <Menu className="w-5 h-5" />
      </button>
      <nav className="flex items-center gap-0.5 sm:gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar">
        {TABS.map((tab) => {
          const isActive = activePath === tab.href || activePath.startsWith(tab.href + '/')
          const count = tab.showBadge ? hotLeadsCount : 0

          if (tab.disabled) {
            return (
              <span
                key={tab.href}
                className="relative flex flex-shrink-0 whitespace-nowrap items-center gap-1.5 px-2 sm:px-3 h-11 text-xs sm:text-sm font-medium text-gray-400 dark:text-gray-600 cursor-not-allowed select-none"
              >
                {tab.label}
              </span>
            )
          }

          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`relative flex flex-shrink-0 whitespace-nowrap items-center gap-1 sm:gap-1.5 px-2 sm:px-3 h-11 text-xs sm:text-sm font-medium transition-colors border-b-2 ${
                isActive
                  ? 'text-blue-600 dark:text-blue-400 border-blue-600 dark:border-blue-400'
                  : 'text-gray-600 dark:text-gray-400 border-transparent hover:text-gray-900 dark:hover:text-gray-100'
              }`}
            >
              {tab.label}
              {tab.showBadge && count > 0 && (
                <span className="ml-0.5 min-w-[18px] h-[18px] inline-flex items-center justify-center rounded-full bg-blue-600 dark:bg-blue-500 text-white text-[10px] font-bold px-1">
                  {count > 99 ? '99+' : count}
                </span>
              )}
            </Link>
          )
        })}
      </nav>

      {/* Cmd+K search trigger */}
      {onSearchClick && (
        <button
          onClick={onSearchClick}
          className="flex items-center justify-center gap-2 min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-900 hover:bg-gray-100 dark:hover:bg-gray-800 border border-gray-200 dark:border-gray-700 transition-colors flex-shrink-0"
          title="Quick jump (Ctrl+K / Cmd+K)"
          aria-label="Search"
        >
          <Search className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Search…</span>
          <kbd className="hidden lg:inline-block text-[10px] font-mono text-gray-400 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded px-1">
            ⌘K
          </kbd>
        </button>
      )}

      <QuickCreateMenu />
      <TopBarNotifications />
      <WorkspaceSwitcher />

      {/* In-app feedback / issue reporting — hidden on < sm (available in mobile drawer) */}
      <Link
        href="/report-issue"
        className="hidden sm:flex flex-shrink-0 items-center justify-center gap-1.5 min-h-[36px] min-w-[36px] px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-gray-100 transition-colors border border-gray-200 dark:border-gray-700"
        title="Send feedback or report an issue"
      >
        <MessageSquare className="w-3.5 h-3.5 flex-shrink-0" />
        <span className="hidden xl:inline">Feedback</span>
      </Link>
    </header>
  )
}
