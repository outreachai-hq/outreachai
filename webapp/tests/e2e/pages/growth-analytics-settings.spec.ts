/**
 * Playwright E2E suite — Growth, Analytics, Settings & Admin pages
 *
 * Covers every Growth, Analytics, Settings & Admin route load (HTTP < 500,
 * zero uncaught pageerror, no Next.js error boundary, visible content/heading),
 * graceful non-admin handling for /admin/users and /admin/issues, dedicated
 * interactive UX assertions (Settings, Marketing, Dashboards modal), and a
 * 390×844 mobile viewport verification with MobileBottomNav & zero horizontal
 * overflow.
 */
import { test, expect, type Page } from '@playwright/test'
import { login, TEST_PASSWORD } from '../helpers'

interface PageRouteSpec {
  readonly path: string
  readonly name: string
  readonly heading: RegExp
  readonly hasAppShellMain?: boolean
}

const GROWTH_ANALYTICS_SETTINGS_ROUTES: readonly PageRouteSpec[] = [
  { path: '/marketing', name: 'Marketing', heading: /^marketing$/i },
  { path: '/marketing/new', name: 'New Marketing Campaign', heading: /new marketing campaign/i },
  { path: '/warmup', name: 'Email Warmup', heading: /email warmup|warmup/i },
  { path: '/captured-posts', name: 'Captured LinkedIn Posts', heading: /captured linkedin posts/i },
  { path: '/schedule', name: 'LinkedIn Scheduler', heading: /scheduler|schedule/i },
  { path: '/analytics', name: 'Analytics', heading: /^analytics$/i },
  { path: '/dashboards', name: 'Dashboards', heading: /^dashboards$/i },
  { path: '/insights', name: 'Insights', heading: /^insights$/i },
  { path: '/activity', name: 'Activity Feed', heading: /activity/i },
  { path: '/deliverability', name: 'Deliverability', heading: /deliverability/i },
  {
    path: '/ai-context',
    name: 'AI Context',
    heading: /outreachai|product information/i,
    hasAppShellMain: false,
  },
  { path: '/settings', name: 'Settings', heading: /^settings$/i },
  { path: '/settings/pipeline', name: 'Pipeline Settings', heading: /pipeline settings/i },
  { path: '/settings/team', name: 'Team Settings', heading: /^team$|workspace/i },
]

const ADMIN_ROUTES: readonly { readonly path: string; readonly name: string }[] = [
  { path: '/admin/users', name: 'Admin Users' },
  { path: '/admin/issues', name: 'Admin Issues' },
]

const MOBILE_VIEWPORT_ROUTES: readonly string[] = [
  '/dashboard',
  '/campaigns',
  '/inbox',
  '/settings',
]

const ERROR_BOUNDARY_PATTERNS: readonly RegExp[] = [
  /application error:\s*a client-side exception/i,
  /unhandled runtime error/i,
  /something went wrong/i,
  /500\s*[-–|]?\s*internal server error/i,
]

async function assertNoErrorBoundary(page: Page, routePath: string): Promise<void> {
  for (const pattern of ERROR_BOUNDARY_PATTERNS) {
    await expect(
      page.getByText(pattern),
      `Error boundary matched ${pattern} on ${routePath}`,
    ).toHaveCount(0)
  }
}

async function assertPageLoadsCleanly(
  page: Page,
  route: PageRouteSpec,
): Promise<void> {
  const pageErrors: string[] = []
  const onPageError = (err: Error) => {
    pageErrors.push(err.message)
  }
  page.on('pageerror', onPageError)

  try {
    const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' })
    expect(
      response?.status() ?? 200,
      `${route.path} returned HTTP >= 500`,
    ).toBeLessThan(500)

    await page.waitForLoadState('networkidle').catch(() => {})

    await assertNoErrorBoundary(page, route.path)

    if (route.hasAppShellMain !== false) {
      await expect(
        page.locator('main').first(),
        `${route.path} should render visible <main> content`,
      ).toBeVisible({ timeout: 15_000 })
    }

    const heading = page.locator('h1').first()
    await expect(
      heading,
      `${route.path} should render a visible <h1> heading`,
    ).toBeVisible({ timeout: 15_000 })
    await expect(heading).toHaveText(route.heading, { timeout: 15_000 })

    expect(pageErrors, `Uncaught pageerror on ${route.path}`).toEqual([])
  } finally {
    page.off('pageerror', onPageError)
  }
}

// ─── 1. Route Smoke Tests ────────────────────────────────────────────────────

test.describe('Growth, Analytics & Settings — Page Load Smoke Tests', () => {
  test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  for (const route of GROWTH_ANALYTICS_SETTINGS_ROUTES) {
    test(`${route.name} (${route.path}) renders cleanly`, async ({ page }) => {
      await assertPageLoadsCleanly(page, route)
    })
  }

  for (const adminRoute of ADMIN_ROUTES) {
    test(`${adminRoute.name} (${adminRoute.path}) handles admin/non-admin access gracefully`, async ({ page }) => {
      const pageErrors: string[] = []
      const onPageError = (err: Error) => {
        pageErrors.push(err.message)
      }
      page.on('pageerror', onPageError)

      try {
        const response = await page.goto(adminRoute.path, { waitUntil: 'domcontentloaded' })
        expect(
          response?.status() ?? 200,
          `${adminRoute.path} returned HTTP >= 500`,
        ).toBeLessThan(500)

        await page.waitForLoadState('networkidle').catch(() => {})
        await assertNoErrorBoundary(page, adminRoute.path)

        const currentUrl = page.url()
        if (/\/(dashboard|onboarding)\b/.test(currentUrl)) {
          // Graceful redirect for non-admin user
          await expect(page.locator('main').first()).toBeVisible({ timeout: 15_000 })
        } else {
          // Either admin view, admin-key gate, or graceful 403 / Admins only message
          const heading = page.locator('h1').first()
          await expect(heading).toBeVisible({ timeout: 15_000 })
          await expect(heading).toHaveText(
            /registered users|admins only|access denied|forbidden|issues admin|issue reports/i,
          )
        }

        expect(pageErrors, `Uncaught pageerror on ${adminRoute.path}`).toEqual([])
      } finally {
        page.off('pageerror', onPageError)
      }
    })
  }
})

// ─── 2. Dedicated Interactive UX Assertions ──────────────────────────────────

test.describe('Growth, Analytics & Settings — Interactive UX', () => {
  test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('Settings: renders core sections, Setup Health / category navigation cleanly', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/settings', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^settings$/i })).toBeVisible({ timeout: 15_000 })

    // Verify all core Settings sections exist and render cleanly
    const expectedSections: readonly string[] = [
      'Connect Chrome Extension',
      'LinkedIn Account',
      'Email Accounts',
      'AI Providers',
      'Enrichment API Keys',
      'Webhooks',
      'Meeting link',
      'Account',
    ]

    for (const sectionTitle of expectedSections) {
      const sectionHeading = page.getByRole('heading', { name: sectionTitle, exact: true }).first()
      await sectionHeading.scrollIntoViewIfNeeded()
      await expect(
        sectionHeading,
        `Settings section "${sectionTitle}" should be visible`,
      ).toBeVisible({ timeout: 10_000 })
    }

    // Verify category navigation (desktop sidebar groups / tabs) and Setup Health banner if present
    const categoryNav = page.locator('main aside nav, main [role="tablist"]').first()
    await expect(categoryNav).toBeVisible()
    for (const groupLabel of ['Channels', 'AI & Data', 'Integrations', 'Account']) {
      await expect(categoryNav.getByText(groupLabel, { exact: false }).first()).toBeVisible()
    }

    // Click a category nav item to verify interactive navigation causes no runtime errors
    const webhooksNavItem = categoryNav.getByText(/webhooks/i).first()
    if (await webhooksNavItem.isVisible()) {
      await webhooksNavItem.click()
    }

    const setupHealth = page.getByText(/setup health|setup status|workspace health/i).first()
    if ((await setupHealth.count()) > 0) {
      await expect(setupHealth).toBeVisible()
    }

    await assertNoErrorBoundary(page, '/settings')
    expect(pageErrors).toEqual([])
  })

  test('Marketing: /marketing lists campaigns/empty state and /marketing/new renders broadcast composer', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    // Marketing index
    await page.goto('/marketing', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^marketing$/i })).toBeVisible({ timeout: 15_000 })

    const newCampaignLink = page.getByRole('link', { name: /new campaign/i }).first()
    await expect(newCampaignLink).toBeVisible()

    // Navigate to Broadcast Composer (/marketing/new)
    await newCampaignLink.click()
    await page.waitForURL(/\/marketing\/new/, { timeout: 15_000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /new marketing campaign/i })).toBeVisible({ timeout: 15_000 })

    // Verify broadcast composer fields render cleanly
    await expect(page.getByPlaceholder(/q3 product/i)).toBeVisible()
    await expect(page.getByPlaceholder(/exciting news/i)).toBeVisible()
    await expect(page.getByPlaceholder(/priya from/i)).toBeVisible()
    await expect(page.getByText(/email account/i).first()).toBeVisible()
    await expect(page.getByText(/recipient list/i).first()).toBeVisible()
    await expect(page.getByRole('link', { name: /^cancel$/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /create/i })).toBeVisible()

    await assertNoErrorBoundary(page, '/marketing/new')
    expect(pageErrors).toEqual([])
  })

  test('Dashboards: clicking create opens styled modal dialog without native window.prompt()', async ({ page }) => {
    const pageErrors: string[] = []
    const nativeDialogs: string[] = []

    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('dialog', async (dialog) => {
      nativeDialogs.push(`${dialog.type()}: ${dialog.message()}`)
      await dialog.dismiss()
    })

    await page.goto('/dashboards', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^dashboards$/i })).toBeVisible({ timeout: 15_000 })

    const createBtn = page
      .getByRole('button', { name: /new dashboard|create your first dashboard/i })
      .first()
    await expect(createBtn).toBeVisible()
    await createBtn.click()

    // Styled modal dialog should appear instead of browser window.prompt()
    const modal = page.locator('[role="dialog"][aria-modal="true"]')
    await expect(modal, 'Clicking New dashboard should open a styled modal dialog').toBeVisible({
      timeout: 5_000,
    })
    await expect(modal.locator('input').first()).toBeVisible()

    // Close modal cleanly via Cancel button
    await modal.getByRole('button', { name: /cancel/i }).click()
    await expect(modal).toBeHidden()

    expect(nativeDialogs, 'Dashboards must not trigger native window.prompt()').toEqual([])
    await assertNoErrorBoundary(page, '/dashboards')
    expect(pageErrors).toEqual([])
  })
})

// ─── 3. Mobile Viewport Checks (390×844) ─────────────────────────────────────

test.describe('Mobile Viewport (390×844) — Bottom Nav & No Horizontal Overflow', () => {
  test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')

  test.use({ viewport: { width: 390, height: 844 } })

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  for (const routePath of MOBILE_VIEWPORT_ROUTES) {
    test(`${routePath} shows MobileBottomNav with no horizontal overflow`, async ({ page }) => {
      const pageErrors: string[] = []
      const onPageError = (err: Error) => {
        pageErrors.push(err.message)
      }
      page.on('pageerror', onPageError)

      try {
        const response = await page.goto(routePath, { waitUntil: 'domcontentloaded' })
        expect(
          response?.status() ?? 200,
          `${routePath} returned HTTP >= 500 on mobile viewport`,
        ).toBeLessThan(500)

        await page.waitForLoadState('networkidle').catch(() => {})
        await assertNoErrorBoundary(page, routePath)

        // MobileBottomNav is visible with primary tabs + More menu button
        const mobileBottomNav = page
          .locator('nav')
          .filter({ has: page.getByRole('button', { name: /open navigation menu/i }) })
        await expect(
          mobileBottomNav,
          `MobileBottomNav should be visible on ${routePath} at 390×844`,
        ).toBeVisible({ timeout: 15_000 })
        await expect(mobileBottomNav.getByRole('link', { name: /^home$/i })).toBeVisible()
        await expect(mobileBottomNav.getByRole('link', { name: /^campaigns$/i })).toBeVisible()
        await expect(mobileBottomNav.getByRole('link', { name: /^inbox$/i })).toBeVisible()

        // No horizontal page overflow
        const dimensions = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }))
        expect(
          dimensions.scrollWidth,
          `Horizontal overflow on ${routePath}: scrollWidth=${dimensions.scrollWidth} > innerWidth+2=${dimensions.innerWidth + 2}`,
        ).toBeLessThanOrEqual(dimensions.innerWidth + 2)

        expect(pageErrors, `Uncaught pageerror on ${routePath} (mobile)`).toEqual([])
      } finally {
        page.off('pageerror', onPageError)
      }
    })
  }
})
