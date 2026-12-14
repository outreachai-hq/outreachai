'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { X, ChevronRight } from 'lucide-react'

const TOUR_KEY = 'navtour_v1'

const STEPS = [
  {
    sectionKey: 'find',
    label: 'FIND & MANAGE',
    emoji: '👤',
    title: 'Build your lead database',
    body: 'Import contacts, create lead lists by job title or company, and track all prospects in one place.',
  },
  {
    sectionKey: 'engage',
    label: 'ENGAGE',
    emoji: '🚀',
    title: 'Launch outreach campaigns',
    body: 'Write multi-step email + LinkedIn sequences, run them as campaigns, review drafts in Queue, and manage replies in Inbox.',
  },
  {
    sectionKey: 'grow',
    label: 'GROW',
    emoji: '🌱',
    title: 'Grow your domain & brand',
    body: 'Warm up your sending domain before cold outreach. Repurpose captured LinkedIn posts and schedule content.',
  },
  {
    sectionKey: 'analyze',
    label: 'ANALYZE',
    emoji: '📊',
    title: "Track what's working",
    body: 'Monitor open rates, reply rates, and deliverability scores. Build custom dashboards for your KPIs.',
  },
]

interface AnchorRect {
  top: number
  left: number
  width: number
  height: number
  sidebarRight: number
}

export default function NavTour() {
  const pathname = usePathname()
  const { data: session } = useSession()
  const [step, setStep] = useState(0)
  const [show, setShow] = useState(false)
  const [anchor, setAnchor] = useState<AnchorRect | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  const dismiss = useCallback(() => {
    try {
      localStorage.setItem(TOUR_KEY, '1')
    } catch {}
    setShow(false)
  }, [])

  const measureAnchor = useCallback((sectionKey: string) => {
    if (typeof window === 'undefined') return
    if (window.innerWidth < 768) {
      setAnchor(null)
      return
    }
    const target = document.querySelector(`[data-nav-section="${sectionKey}"]`) as HTMLElement | null
    const sidebar = document.querySelector('[data-sidebar-root]') as HTMLElement | null
    if (!target || !sidebar) {
      setAnchor(null)
      return
    }
    target.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    const rect = target.getBoundingClientRect()
    const sidebarRect = sidebar.getBoundingClientRect()
    if (sidebarRect.width <= 0) {
      setAnchor(null)
      return
    }
    setAnchor({
      top: rect.top,
      left: sidebarRect.left + 4,
      width: Math.max(48, sidebarRect.width - 8),
      height: Math.max(24, rect.height),
      sidebarRight: sidebarRect.right,
    })
  }, [])

  // Only auto-open on '/dashboard' on desktop when user hasn't dismissed or completed onboarding
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (pathname !== '/dashboard') {
      setShow(false)
      return
    }
    if (window.innerWidth < 768) return
    const onboardingCompleted = Boolean((session?.user as { onboardingCompleted?: boolean } | undefined)?.onboardingCompleted)
    if (onboardingCompleted) return
    try {
      if (!localStorage.getItem(TOUR_KEY)) {
        const t = setTimeout(() => {
          if (window.innerWidth >= 768 && window.location.pathname === '/dashboard') {
            setShow(true)
          }
        }, 900)
        return () => clearTimeout(t)
      }
    } catch {}
  }, [pathname, session])

  useEffect(() => {
    if (!show) return
    const sectionKey = STEPS[step].sectionKey
    measureAnchor(sectionKey)

    const onResize = () => {
      if (window.innerWidth < 768) {
        dismiss()
        return
      }
      measureAnchor(sectionKey)
    }
    const onScroll = () => measureAnchor(sectionKey)
    const onOutsideClick = (e: MouseEvent) => {
      if (cardRef.current && !cardRef.current.contains(e.target as Node)) {
        dismiss()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }

    const navEl = document.querySelector('[data-sidebar-nav]')
    window.addEventListener('resize', onResize)
    navEl?.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('mousedown', onOutsideClick)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('resize', onResize)
      navEl?.removeEventListener('scroll', onScroll)
      document.removeEventListener('mousedown', onOutsideClick)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [show, step, measureAnchor, dismiss])

  function next() {
    if (step < STEPS.length - 1) setStep((s) => s + 1)
    else dismiss()
  }

  if (!show || !anchor || pathname !== '/dashboard') return null

  const cur = STEPS[step]
  const isLast = step === STEPS.length - 1
  const cardTop = Math.min(
    Math.max(anchor.top + anchor.height / 2, 160),
    typeof window !== 'undefined' ? window.innerHeight - 130 : anchor.top
  )

  return (
    <>
      {/* Sidebar section highlight anchored to real DOM rect */}
      <div
        className="hidden md:block fixed z-[45] pointer-events-none rounded-md"
        style={{
          left: anchor.left,
          top: anchor.top - 2,
          width: anchor.width,
          height: anchor.height + 4,
          background: 'rgba(59, 130, 246, 0.1)',
          outline: '1px solid rgba(59, 130, 246, 0.3)',
          transition: 'top 0.2s ease, width 0.2s ease',
        }}
      />

      {/* Tour card */}
      <div
        ref={cardRef}
        className="hidden md:block fixed z-50 w-[272px] bg-white dark:bg-gray-900 rounded-xl shadow-xl border border-gray-200 dark:border-gray-700 overflow-hidden"
        style={{
          left: anchor.sidebarRight + 12,
          top: cardTop,
          transform: 'translateY(-50%)',
          transition: 'top 0.2s ease, left 0.2s ease',
        }}
      >
        <div className="absolute left-0 inset-y-0 w-1 bg-blue-600" />

        <div className="pl-5 pr-4 py-4">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <span className="text-base leading-none">{cur.emoji}</span>
              <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-widest">
                {cur.label}
              </span>
            </div>
            <button
              onClick={dismiss}
              aria-label="Close tour"
              className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-1">
            {cur.title}
          </p>
          <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
            {cur.body}
          </p>

          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-gray-100 dark:border-gray-800">
            <div className="flex items-center gap-1">
              {STEPS.map((_, i) => (
                <div
                  key={i}
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    i === step
                      ? 'bg-blue-600 dark:bg-blue-400'
                      : 'bg-gray-200 dark:bg-gray-700'
                  }`}
                  style={{ width: i === step ? 16 : 6 }}
                />
              ))}
            </div>

            <div className="flex items-center gap-2">
              {!isLast && (
                <button
                  onClick={dismiss}
                  className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
                >
                  Skip
                </button>
              )}
              <button
                onClick={next}
                className="flex items-center gap-1 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-lg transition-colors"
              >
                {isLast ? 'Got it!' : 'Next'}
                {!isLast && <ChevronRight className="w-3 h-3" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}
