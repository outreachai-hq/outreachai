// Mixpanel product analytics (browser only). Does nothing until
// NEXT_PUBLIC_MIXPANEL_TOKEN is set.
//
// This app is full of other people's contact details, so automatic click capture and
// session recording stay off, full URLs are never sent (they can carry tokens), and
// event properties must be counts or fixed labels, never lead names, emails or messages.

import type { Mixpanel } from 'mixpanel-browser'

const TOKEN = process.env.NEXT_PUBLIC_MIXPANEL_TOKEN?.trim()
// The host must match where the Mixpanel project stores its data (US by default).
const API_HOST = process.env.NEXT_PUBLIC_MIXPANEL_HOST?.trim() || 'https://api-js.mixpanel.com'

// Logged-out visitors get this shared demo session (lib/judgeSandbox.ts).
const DEMO_EMAIL = 'demo@booked.agent'
const LAST_LOGIN_KEY = 'analytics_last_login'

export type AnalyticsEvent =
  | 'Page Viewed'
  | 'Signed Up'
  | 'Logged In'
  | 'Agent Run Finished'
  | 'Bulk Send Started'
  | 'Lead List Downloaded'

export interface AnalyticsUser {
  id?: string
  name?: string | null
  email?: string | null
  plan?: string
  loginAt?: number
  isNewUser?: boolean
}

let loading: Promise<Mixpanel | null> | null = null

/** Loaded on demand, so it never slows down the first paint. */
function load(): Promise<Mixpanel | null> {
  if (!TOKEN || typeof window === 'undefined') return Promise.resolve(null)
  loading ??= import('mixpanel-browser/src/loaders/loader-module-core')
    .then((mod) => {
      // This loader skips the session recorder; its type file forgets the default export.
      const mixpanel = (mod as unknown as { default: Mixpanel }).default
      mixpanel.init(TOKEN, {
        api_host: API_HOST,
        persistence: 'localStorage',
        autocapture: false,
        track_pageview: false,
        record_sessions_percent: 0,
        property_blacklist: ['$current_url', '$referrer', '$initial_referrer'],
      })
      return mixpanel
    })
    .catch(() => null)
  return loading
}

/** Analytics must never break the page: every failure is swallowed. */
function run(fn: (mp: Mixpanel) => void): Promise<void> {
  return load()
    .then((mp) => { if (mp) fn(mp) })
    .catch(() => {})
}

export function track(event: AnalyticsEvent, props?: Record<string, string | number | boolean>) {
  return run((mp) => mp.track(event, props))
}

/** `/campaigns/cmy74awfi0000tupc1x9oeifz` → `/campaigns/[id]`, so pages group together. */
export function cleanPath(pathname: string): string {
  return pathname
    .split('/')
    .map((part) => (/^(?=.*\d)[A-Za-z0-9_-]{16,}$/.test(part) ? '[id]' : part))
    .join('/')
}

/** Pages opened by our users' prospects and clients, who never agreed to our tracking. */
export function isTrackedPath(pathname: string): boolean {
  return !/^\/(meet|share)(\/|$)/.test(pathname)
}

/** The signed-in person, or null for visitors (including the shared demo session). */
export function realUser(user: AnalyticsUser | null | undefined): AnalyticsUser | null {
  return user?.id && user.email !== DEMO_EMAIL ? user : null
}

/** Ties this browser to the user, and records each sign-in once, whatever the login method. */
export function identifyUser(user: AnalyticsUser) {
  return run((mp) => {
    if (!user.id) return
    const known = mp.get_property('$user_id')
    if (known && known !== user.id) mp.reset()
    mp.identify(user.id)
    mp.people.set({
      ...(user.email && { $email: user.email }),
      ...(user.name && { $name: user.name }),
    })
    if (!user.loginAt) return
    const stamp = `${user.id}:${user.loginAt}`
    if (localStorage.getItem(LAST_LOGIN_KEY) === stamp) return
    localStorage.setItem(LAST_LOGIN_KEY, stamp)
    mp.track(user.isNewUser ? 'Signed Up' : 'Logged In')
  })
}

/** After sign-out, so the next person on this browser is not mixed up with the last one. */
export function forgetUser() {
  return run((mp) => { if (mp.get_property('$user_id')) mp.reset() })
}

/** Removes the person's name and email from Mixpanel when they delete their account. */
export function deleteAnalyticsProfile() {
  return run((mp) => { if (mp.get_property('$user_id')) mp.people.delete_user() })
}
