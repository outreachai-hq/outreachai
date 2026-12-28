'use client'

import { useState, useEffect, useRef, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import {
  Search, Home, Bot, Users, User, UserSearch, Building2, TrendingUp, Flame,
  Megaphone, GitBranch, Inbox, ListChecks, CheckSquare, Zap, Calendar,
  Newspaper, BarChart2, Activity, Shield, Settings, Download, Plus,
  FileText, Sparkles, CalendarClock, Mail, Phone, CalendarDays, MessageCircle, // CreditCard, // PAYMENTS OFF
} from 'lucide-react'

interface CommandItem {
  id: string
  label: string
  category: 'Quick Action' | 'Navigate' | 'Tools & Settings'
  href: string
  keywords: string
  icon: React.ComponentType<{ className?: string }>
}

const COMMANDS: CommandItem[] = [
  // Quick Actions
  { id: 'new-campaign', label: 'Create new campaign', category: 'Quick Action', href: '/campaigns/new', keywords: 'new launch outreach campaign', icon: Plus },
  { id: 'new-leads', label: 'Import leads / New lead list', category: 'Quick Action', href: '/leads', keywords: 'csv import prospects list', icon: Users },
  { id: 'open-queue', label: 'Review Outreach Queue', category: 'Quick Action', href: '/outreach-queue', keywords: 'approve drafts send queue', icon: ListChecks },
  { id: 'open-inbox', label: 'Check Inbox replies', category: 'Quick Action', href: '/inbox', keywords: 'messages replies linkedin email', icon: Inbox },

  // Navigate
  { id: 'nav-dashboard', label: 'Home / Dashboard', category: 'Navigate', href: '/dashboard', keywords: 'home overview stats', icon: Home },
  { id: 'nav-booked', label: 'Booked Autonomous Agent', category: 'Navigate', href: '/booked', keywords: 'booked autonomous ai sales agent meetings', icon: CalendarDays },
  { id: 'nav-agent', label: 'AI Agent', category: 'Navigate', href: '/agent', keywords: 'ai copilot write draft', icon: Bot },
  // PAYMENTS OFF
  // { id: 'nav-stripe-demo', label: 'Stripe Outcome Billing Demo', category: 'Navigate', href: '/stripe-demo', keywords: 'stripe billing outcome meters credits demo', icon: CreditCard },
  { id: 'nav-contacts', label: 'Contacts', category: 'Navigate', href: '/contacts', keywords: 'people crm database', icon: User },
  { id: 'nav-leads', label: 'Lead Lists', category: 'Navigate', href: '/leads', keywords: 'prospects audience lists', icon: Users },
  { id: 'nav-finder', label: 'LinkedIn Finder', category: 'Navigate', href: '/leads/linkedin-finder', keywords: 'search find linkedin', icon: UserSearch },
  { id: 'nav-enrichment', label: 'Contact Finder', category: 'Navigate', href: '/enrichment', keywords: 'contact finder enrichment lead email phone apollo hunter', icon: UserSearch },
  { id: 'nav-companies', label: 'Companies', category: 'Navigate', href: '/companies', keywords: 'accounts organizations', icon: Building2 },
  { id: 'nav-pipeline', label: 'CRM Pipeline', category: 'Navigate', href: '/pipeline', keywords: 'deals kanban sales', icon: TrendingUp },
  { id: 'nav-hot-leads', label: 'Hot Leads', category: 'Navigate', href: '/hot-leads', keywords: 'intent high score', icon: Flame },
  { id: 'nav-campaigns', label: 'Campaigns', category: 'Navigate', href: '/campaigns', keywords: 'outreach runs active', icon: Megaphone },
  { id: 'nav-sequences', label: 'Sequences', category: 'Navigate', href: '/sequences', keywords: 'steps blueprints cadence', icon: GitBranch },
  { id: 'nav-whatsapp', label: 'WhatsApp Hub', category: 'Navigate', href: '/whatsapp', keywords: 'whatsapp chat baileys messages qr', icon: MessageCircle },
  { id: 'nav-calls', label: 'Calls & Dialer', category: 'Navigate', href: '/calls', keywords: 'calls dialer voip phone log outbound', icon: Phone },
  { id: 'nav-templates', label: 'Message Templates', category: 'Navigate', href: '/templates', keywords: 'email linkedin templates snippets', icon: FileText },
  { id: 'nav-email', label: 'Bulk Mail & Messages', category: 'Navigate', href: '/email', keywords: 'smtp cold email send bulk whatsapp import csv excel', icon: Mail },
  { id: 'nav-tasks', label: 'Tasks', category: 'Navigate', href: '/tasks', keywords: 'todo followups', icon: CheckSquare },
  { id: 'nav-workflows', label: 'Workflows', category: 'Navigate', href: '/workflows', keywords: 'automation triggers rules', icon: Zap },
  { id: 'nav-bookings', label: 'Bookings', category: 'Navigate', href: '/bookings', keywords: 'meetings calendar slots', icon: Calendar },
  { id: 'nav-signals', label: 'Signal Agents', category: 'Navigate', href: '/signals', keywords: 'signals buying intent watchlists job change funding website', icon: Zap },
  { id: 'nav-marketing', label: 'Marketing Broadcasts', category: 'Navigate', href: '/marketing', keywords: 'broadcast newsletter ab test', icon: Megaphone },
  { id: 'nav-warmup', label: 'Email Warmup', category: 'Navigate', href: '/warmup', keywords: 'reputation inbox placement', icon: Flame },
  { id: 'nav-captured', label: 'Captured Posts', category: 'Navigate', href: '/captured-posts', keywords: 'linkedin content repurpose', icon: Newspaper },
  { id: 'nav-schedule', label: 'Content Schedule', category: 'Navigate', href: '/schedule', keywords: 'linkedin posts schedule calendar', icon: CalendarClock },
  { id: 'nav-analytics', label: 'Reports & Analytics', category: 'Navigate', href: '/analytics', keywords: 'metrics charts conversion', icon: BarChart2 },
  { id: 'nav-dashboards', label: 'Custom Dashboards', category: 'Navigate', href: '/dashboards', keywords: 'widgets kpi', icon: BarChart2 },
  { id: 'nav-insights', label: 'Insights', category: 'Navigate', href: '/insights', keywords: 'performance breakdown', icon: Activity },
  { id: 'nav-activity', label: 'Activity Feed', category: 'Navigate', href: '/activity', keywords: 'log history events', icon: Activity },
  { id: 'nav-deliverability', label: 'Deliverability', category: 'Navigate', href: '/deliverability', keywords: 'spf dkim dmarc dns', icon: Shield },

  // Tools & Settings
  { id: 'nav-ai-context', label: 'AI Context & ICP', category: 'Tools & Settings', href: '/ai-context', keywords: 'icp product pitch persona ai', icon: Sparkles },
  { id: 'nav-extension', label: 'Chrome Extension', category: 'Tools & Settings', href: '/download-extension', keywords: 'chrome plugin linkedin install', icon: Download },
  { id: 'nav-settings-pipeline', label: 'Pipeline Stage Settings', category: 'Tools & Settings', href: '/settings/pipeline', keywords: 'pipeline stages crm settings probability deal', icon: TrendingUp },
  { id: 'nav-team', label: 'Team & Workspaces', category: 'Tools & Settings', href: '/settings/team', keywords: 'invite members workspace', icon: Users },
  { id: 'nav-settings', label: 'Settings', category: 'Tools & Settings', href: '/settings', keywords: 'smtp ai keys webhooks mcp profile', icon: Settings },
]

export default function CommandPalette({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return COMMANDS
    return COMMANDS.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    )
  }, [query])

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  function select(item: CommandItem) {
    onClose()
    router.push(item.href)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault()
      select(filtered[activeIndex])
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4 bg-black/50 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div
        className="w-full max-w-lg bg-white dark:bg-gray-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-100 dark:border-gray-800">
          <Search className="w-4 h-4 text-gray-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any page or action…"
            className="flex-1 bg-transparent text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-block text-[10px] font-mono text-gray-400 border border-gray-200 dark:border-gray-700 rounded px-1.5 py-0.5">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-400">No matching commands.</p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon
              const active = idx === activeIndex
              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => select(item)}
                  className={`w-full flex items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
                      : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                  }`}
                >
                  <Icon className="w-4 h-4 flex-shrink-0 opacity-75" />
                  <span className="flex-1 truncate font-medium">{item.label}</span>
                  <span className="text-[11px] text-gray-400 dark:text-gray-500">
                    {item.category}
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
