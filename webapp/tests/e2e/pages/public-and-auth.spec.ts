import { test, expect, type Page, type Response } from '@playwright/test'

// ---------------------------------------------------------------------------
// Shared page-health instrumentation
// ---------------------------------------------------------------------------

interface PageHealthTracker {
  pageErrors: string[]
  serverErrors: string[]
  console500s: string[]
  assertHealthy: (response: Response | null, route: string) => Promise<void>
}

const NEXT_ERROR_BOUNDARY_RE =
  /application error:\s*a client-side exception|internal server error|this page could not be found|__next_error__/i

function trackPageHealth(page: Page): PageHealthTracker {
  const pageErrors: string[] = []
  const serverErrors: string[] = []
  const console500s: string[] = []

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  page.on('console', (msg) => {
    if (msg.type() === 'error' && /\b50\d\b|internal server error/i.test(msg.text())) {
      console500s.push(msg.text())
    }
  })

  async function assertHealthy(response: Response | null, route: string) {
    expect(response, `Expected HTTP response for ${route}`).not.toBeNull()
    const status = response!.status()
    expect(status, `Expected HTTP status < 500 on ${route}, got ${status}`).toBeLessThan(500)
    expect(status, `Expected HTTP 200 on ${route}, got ${status}`).toBe(200)

    const bodyText = (await page.locator('body').innerText()).trim()
    expect(bodyText.length, `Expected non-blank page body on ${route}`).toBeGreaterThan(10)
    expect(bodyText, `Unexpected Next.js error boundary on ${route}`).not.toMatch(NEXT_ERROR_BOUNDARY_RE)

    expect(pageErrors, `Uncaught pageerror(s) on ${route}`).toEqual([])
    expect(serverErrors, `HTTP 5xx network response(s) on ${route}`).toEqual([])
    expect(console500s, `Console 5xx error(s) on ${route}`).toEqual([])
  }

  return { pageErrors, serverErrors, console500s, assertHealthy }
}

// ---------------------------------------------------------------------------
// Route tables
// ---------------------------------------------------------------------------

interface PageSpec {
  path: string
  /** Whether the page renders a visible <h1> when visited directly */
  hasHeading: boolean
  /** Fallback text matcher for pages without an <h1> (e.g. missing-token views) */
  contentMatcher?: RegExp
}

const PUBLIC_MARKETING_AND_LEGAL_PAGES: PageSpec[] = [
  { path: '/',                   hasHeading: true },
  { path: '/features',           hasHeading: true },
  { path: '/about',              hasHeading: true },
  { path: '/privacy',            hasHeading: true, contentMatcher: /privacy policy/i },
  { path: '/terms',              hasHeading: true, contentMatcher: /terms of service/i },
  { path: '/changelog',          hasHeading: true, contentMatcher: /what's new/i },
  { path: '/share',              hasHeading: true, contentMatcher: /all set|outreachai/i },
  { path: '/join',               hasHeading: false, contentMatcher: /invalid invite link|invited|sign in/i },
  { path: '/report-issue',       hasHeading: true, contentMatcher: /report an issue/i },
  { path: '/vs/apollo',          hasHeading: true, contentMatcher: /apollo/i },
  { path: '/vs/hubspot',         hasHeading: true, contentMatcher: /hubspot/i },
  { path: '/vs/instantly',       hasHeading: true, contentMatcher: /instantly/i },
  { path: '/vs/lemlist',         hasHeading: true, contentMatcher: /lemlist/i },
  { path: '/vs/saleshandy',      hasHeading: true, contentMatcher: /saleshandy/i },
  { path: '/vs/webengage',       hasHeading: true, contentMatcher: /webengage/i },
  { path: '/download-extension', hasHeading: true },
  { path: '/welcome-extension',  hasHeading: true },
]

const AUTH_PAGES: PageSpec[] = [
  { path: '/login',                  hasHeading: true,  contentMatcher: /welcome back/i },
  { path: '/login?source=extension', hasHeading: true,  contentMatcher: /welcome back/i },
  { path: '/signup',                 hasHeading: true,  contentMatcher: /create your account/i },
  { path: '/forgot-password',        hasHeading: true,  contentMatcher: /forgot password/i },
  { path: '/reset-password',         hasHeading: false, contentMatcher: /invalid reset link|set new password/i },
  { path: '/auth-error',             hasHeading: true,  contentMatcher: /authentication error/i },
]

const PROTECTED_ROUTES = ['/dashboard', '/campaigns', '/inbox', '/settings']

// ---------------------------------------------------------------------------
// 1. Public marketing & legal pages (unauthenticated)
// ---------------------------------------------------------------------------

test.describe('Public marketing & legal pages', () => {
  for (const spec of PUBLIC_MARKETING_AND_LEGAL_PAGES) {
    test(`renders ${spec.path} cleanly without errors`, async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto(spec.path, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      if (spec.hasHeading) {
        const heading = page.locator('h1').first()
        await expect(heading).toBeVisible({ timeout: 10_000 })
        await expect(heading).not.toBeEmpty()
      }

      if (spec.contentMatcher) {
        await expect(page.locator('body')).toContainText(spec.contentMatcher, { timeout: 10_000 })
      }

      await health.assertHealthy(response, spec.path)
    })
  }
})

// ---------------------------------------------------------------------------
// 2. Auth pages (unauthenticated)
// ---------------------------------------------------------------------------

test.describe('Auth pages (unauthenticated)', () => {
  for (const spec of AUTH_PAGES) {
    test(`renders ${spec.path} cleanly without errors`, async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto(spec.path, { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      if (spec.hasHeading) {
        const heading = page.locator('h1').first()
        await expect(heading).toBeVisible({ timeout: 10_000 })
        await expect(heading).not.toBeEmpty()
      }

      if (spec.contentMatcher) {
        await expect(page.locator('body')).toContainText(spec.contentMatcher, { timeout: 10_000 })
      }

      await health.assertHealthy(response, spec.path)
    })
  }
})

// ---------------------------------------------------------------------------
// 3. Dedicated interactive public & auth flows
// ---------------------------------------------------------------------------

test.describe('Extension & Auth interactive flows', () => {
  test('/login?source=extension displays extension sign-in context, OAuth, and Email controls', async ({ page }) => {
    const health = trackPageHealth(page)

    const response = await page.goto('/login?source=extension', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})

    // Extension context banner
    await expect(page.getByText(/chrome extension/i)).toBeVisible({ timeout: 10_000 })

    // OAuth provider controls
    await expect(page.getByRole('button', { name: /google/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /github/i })).toBeVisible()

    // Email + password controls
    await expect(page.getByLabel(/email address/i)).toBeVisible()
    await expect(page.getByLabel(/password/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /^sign in$/i })).toBeVisible()

    // Navigation links
    await expect(page.getByRole('link', { name: /forgot password/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /sign up/i })).toBeVisible()

    await health.assertHealthy(response, '/login?source=extension')
  })

  test('/welcome-extension renders the extension connect flow cleanly', async ({ page }) => {
    const health = trackPageHealth(page)

    const response = await page.goto('/welcome-extension', { waitUntil: 'domcontentloaded' })

    // Initial render should show either linking animation or connect account state
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 10_000 })

    // After the brief auto-advance timer (or immediately if already on connect/sign-in step),
    // the user should see actionable connect / sign-in / LinkedIn controls.
    const connectHeading = page.getByRole('heading', {
      name: /connect your account|you're all set|sign in|extension/i,
    })
    await expect(connectHeading.first()).toBeVisible({ timeout: 10_000 })

    const interactiveControl = page
      .getByRole('button', { name: /connect to dashboard|refresh account|sign in/i })
      .or(page.getByRole('link', { name: /open linkedin|sign in|go to dashboard|create one free/i }))
    await expect(interactiveControl.first()).toBeVisible({ timeout: 10_000 })

    await health.assertHealthy(response, '/welcome-extension')
  })

  test('/reset-password with token renders password reset form', async ({ page }) => {
    const health = trackPageHealth(page)

    const response = await page.goto('/reset-password?token=e2e-sample-token', {
      waitUntil: 'domcontentloaded',
    })

    await expect(page.getByRole('heading', { name: /set new password/i })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByPlaceholder(/at least 8 characters/i)).toBeVisible()
    await expect(page.getByPlaceholder(/repeat password/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /reset password/i })).toBeVisible()

    await health.assertHealthy(response, '/reset-password?token=e2e-sample-token')
  })

  test('/auth-error?error=AccessDenied renders contextual error guidance', async ({ page }) => {
    const health = trackPageHealth(page)

    const response = await page.goto('/auth-error?error=AccessDenied', {
      waitUntil: 'domcontentloaded',
    })

    await expect(page.getByRole('heading', { name: /access denied/i })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByRole('link', { name: /back to sign in/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /sign up with email/i })).toBeVisible()

    await health.assertHealthy(response, '/auth-error?error=AccessDenied')
  })
})

// ---------------------------------------------------------------------------
// 4. Protected route auth guards (unauthenticated → /login)
// ---------------------------------------------------------------------------

test.describe('Protected pages redirect unauthenticated users to /login', () => {
  test.beforeEach(async ({ context }) => {
    await context.clearCookies()
  })

  for (const route of PROTECTED_ROUTES) {
    test(`unauthenticated access to ${route} redirects to /login`, async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto(route, { waitUntil: 'domcontentloaded' })
      await expect(page).toHaveURL(/\/login/, { timeout: 15_000 })
      await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible({ timeout: 10_000 })

      await health.assertHealthy(response, route)
    })
  }
})
