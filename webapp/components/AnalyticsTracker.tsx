'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { cleanPath, forgetUser, identifyUser, isTrackedPath, realUser, track } from '@/lib/analytics'

/** Tells Mixpanel who is using the site and which pages they open. Renders nothing. */
export function AnalyticsTracker() {
  const pathname = usePathname()
  const { data: session, status } = useSession()
  const user = realUser(session?.user)
  const tracked = isTrackedPath(pathname)
  const ready = status !== 'loading' && tracked

  // Declared before the page view effect, so the view is counted for the right person.
  useEffect(() => {
    if (!ready) return
    if (user) void identifyUser(user)
    else void forgetUser()
    // `user` is a new object on every session refresh; these are the parts that matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, user?.id, user?.loginAt])

  useEffect(() => {
    if (ready) void track('Page Viewed', { path: cleanPath(pathname), signed_in: Boolean(user) })
    // Only a new page counts as a view, not a change of login state on the same page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pathname])

  return null
}
