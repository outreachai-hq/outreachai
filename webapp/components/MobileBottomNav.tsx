'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Home, User, Megaphone, Inbox, MoreHorizontal } from 'lucide-react'

const BOTTOM_TABS = [
  { href: '/dashboard', label: 'Home', icon: Home },
  { href: '/contacts', label: 'Contacts', icon: User },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/inbox', label: 'Inbox', icon: Inbox },
]

interface MobileBottomNavProps {
  onMoreClick: () => void
}

export default function MobileBottomNav({ onMoreClick }: MobileBottomNavProps) {
  const pathname = usePathname()

  return (
    // Fix 1: pb-[env(safe-area-inset-bottom)] for iPhone home bar; pb-safe was invalid
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      className="md:hidden fixed bottom-0 inset-x-0 z-30 backdrop-blur-md bg-white/95 dark:bg-gray-950/95 border-t border-gray-200 dark:border-gray-800 flex items-center justify-around pb-[env(safe-area-inset-bottom)]"
    >
      {BOTTOM_TABS.map(({ href, label, icon: Icon }) => {
        const isActive =
          pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'))
        return (
          <Link
            key={href}
            href={href}
            aria-current={isActive ? 'page' : undefined}
            className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[48px] min-w-[44px] h-16 transition-all active:scale-95 ${
              isActive
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 inset-x-3 h-0.5 rounded-b-full bg-blue-600 dark:bg-blue-400"
              />
            )}
            {/* Fix 4: use strokeWidth prop instead of stroke-[2.5] class */}
            <Icon className="w-5 h-5" strokeWidth={isActive ? 2.5 : 2} />
            <span className="text-[10px] font-medium leading-none">{label}</span>
          </Link>
        )
      })}
      {/* Fix 8: aria-label for screen readers */}
      <button
        type="button"
        onClick={onMoreClick}
        aria-label="Open navigation menu"
        className="relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[48px] min-w-[44px] h-16 transition-all active:scale-95 text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
      >
        <MoreHorizontal className="w-5 h-5" />
        <span className="text-[10px] font-medium leading-none">More</span>
      </button>
    </nav>
  )
}
