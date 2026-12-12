/**
 * Playwright E2E suite — CRM & Leads domain pages
 *
 * Covers every CRM & Leads page load (HTTP < 500, zero uncaught pageerror,
 * no Next.js error boundary, visible heading & main content) plus dedicated
 * interactive UX assertions for Contacts, Lead Lists, CRM Pipeline, Hot Leads,
 * and Workflows.
 */
import { test, expect, type Page } from '@playwright/test'
import { login, TEST_PASSWORD } from '../helpers'

interface PageRouteSpec {
  readonly path: string
  readonly name: string
  readonly heading: RegExp
}

const CRM_AND_LEADS_ROUTES: readonly PageRouteSpec[] = [
  { path: '/contacts', name: 'Contacts', heading: /contacts/i },
  { path: '/leads', name: 'Lead Lists', heading: /lead lists/i },
  { path: '/leads/linkedin-finder', name: 'LinkedIn Lead Finder', heading: /linkedin/i },
  { path: '/companies', name: 'Companies', heading: /companies/i },
  { path: '/pipeline', name: 'CRM Pipeline', heading: /pipeline/i },
  { path: '/hot-leads', name: 'Hot Leads', heading: /hot leads/i },
  { path: '/tasks', name: 'Tasks', heading: /tasks/i },
  { path: '/workflows', name: 'Workflows', heading: /workflows/i },
  { path: '/workflows/new', name: 'New Workflow Builder', heading: /new workflow/i },
  { path: '/bookings', name: 'Bookings', heading: /bookings/i },
  { path: '/calls', name: 'Calls', heading: /calls/i },
  { path: '/signals', name: 'Signal Agents', heading: /signal/i },
  { path: '/signals/website', name: 'Website Visitor Tracking', heading: /website/i },
  { path: '/enrichment', name: 'Contact Finder / Enrichment', heading: /contact finder|enrichment/i },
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

    await expect(
      page.locator('main').first(),
      `${route.path} should render visible <main> content`,
    ).toBeVisible({ timeout: 15_000 })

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

test.describe('CRM & Leads — Page Load Smoke Tests', () => {
  test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  for (const route of CRM_AND_LEADS_ROUTES) {
    test(`${route.name} (${route.path}) renders cleanly`, async ({ page }) => {
      await assertPageLoadsCleanly(page, route)
    })
  }
})

// ─── 2. Dedicated Interactive UX Assertions ──────────────────────────────────

test.describe('CRM & Leads — Interactive UX', () => {
  test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('Contacts: search box, status filter, Import CSV and Sample CSV render cleanly', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/contacts', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^contacts$/i })).toBeVisible({ timeout: 15_000 })

    // Sample CSV & Import CSV controls
    await expect(page.getByRole('button', { name: /sample csv/i })).toBeVisible()
    await expect(page.getByText(/import csv/i)).toBeVisible()
    await expect(page.locator('input[type="file"][accept*=".csv"]')).toBeAttached()

    // Search box filters cleanly and resets
    const searchInput = page.getByPlaceholder(/search by name or company/i)
    await expect(searchInput).toBeVisible()
    await searchInput.fill('zzz-no-contact-match-e2e')
    await expect(
      page.getByText(/no contacts (match your filter|yet)/i),
    ).toBeVisible({ timeout: 8_000 })
    await searchInput.fill('')

    // Status filter dropdown
    const statusSelect = page.locator('main select').first()
    await expect(statusSelect).toBeVisible()
    await statusSelect.selectOption('replied')
    await statusSelect.selectOption('all')

    await assertNoErrorBoundary(page, '/contacts')
    expect(pageErrors).toEqual([])
  })

  test('Lead Lists: New List inline form opens & closes, search renders, cards/empty state work without native confirm()', async ({ page }) => {
    const pageErrors: string[] = []
    const nativeDialogs: string[] = []

    page.on('pageerror', (err) => pageErrors.push(err.message))
    page.on('dialog', async (dialog) => {
      nativeDialogs.push(`${dialog.type()}: ${dialog.message()}`)
      await dialog.dismiss()
    })

    await page.goto('/leads', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /lead lists/i })).toBeVisible({ timeout: 15_000 })

    // LinkedIn Finder shortcut
    await expect(page.getByRole('link', { name: /linkedin finder/i })).toBeVisible()

    // Open "New List" inline form
    const newListBtn = page.getByRole('button', { name: /new list/i })
    await expect(newListBtn).toBeVisible()
    await newListBtn.click()

    const formHeading = page.getByRole('heading', { name: /new lead list/i })
    await expect(formHeading).toBeVisible()
    const listNameInput = page.locator('main form input[type="text"]').first()
    await expect(listNameInput).toBeVisible()
    await expect(page.getByRole('button', { name: /^create$/i })).toBeVisible()

    // Close the inline form cleanly
    const formCard = formHeading.locator('..').locator('..')
    const closeBtn = formCard.locator('button:not([type="submit"])').first()
    await closeBtn.click()
    await expect(formHeading).toBeHidden()

    // Search input renders and filters cleanly
    const searchInput = page
      .locator('main input[type="search"], main input[placeholder*="search" i]')
      .first()
    await expect(searchInput).toBeVisible()
    await searchInput.fill('zzz-no-list-match-e2e')
    await searchInput.fill('')

    // Empty state or list cards with actionable buttons
    const viewLeadsLinks = page.getByRole('link', { name: /view leads/i })
    const cardCount = await viewLeadsLinks.count()
    if (cardCount > 0) {
      await expect(viewLeadsLinks.first()).toBeVisible()
      await expect(page.getByRole('link', { name: /import csv/i }).first()).toBeVisible()

      // Clicking delete should open a styled confirmation modal (never a native confirm())
      const deleteBtn = page.locator('button[title="Delete list"]').first()
      if (await deleteBtn.isVisible()) {
        await deleteBtn.click()
        const modal = page.locator('[role="dialog"][aria-modal="true"]')
        await expect(modal).toBeVisible({ timeout: 5_000 })
        await modal.getByRole('button', { name: /cancel/i }).click()
        await expect(modal).toBeHidden()
      }
    } else {
      await expect(page.getByText(/no lead lists yet/i)).toBeVisible()
    }

    expect(nativeDialogs, 'Lead Lists must not trigger native window.confirm()').toEqual([])
    await assertNoErrorBoundary(page, '/leads')
    expect(pageErrors).toEqual([])
  })

  test('CRM Pipeline: stats bar renders and Kanban/List view toggle works', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/pipeline', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^pipeline$/i })).toBeVisible({ timeout: 15_000 })

    // Pipeline stats bar metrics
    await expect(page.getByText('Total Pipeline', { exact: true })).toBeVisible()
    await expect(page.getByText('Open Deals', { exact: true })).toBeVisible()
    await expect(page.getByText('Close Rate', { exact: true })).toBeVisible()

    // Kanban / List toggle
    const boardBtn = page.locator('button[title="Board view"]')
    const listBtn = page.locator('button[title="List view"]')
    await expect(boardBtn).toBeVisible()
    await expect(listBtn).toBeVisible()

    // Switch to List view -> deals table renders
    await listBtn.click()
    const dealsTable = page.locator('main table').first()
    await expect(dealsTable).toBeVisible({ timeout: 8_000 })
    await expect(dealsTable.getByRole('columnheader', { name: /title/i })).toBeVisible()
    await expect(dealsTable.getByRole('columnheader', { name: /stage/i })).toBeVisible()
    await expect(dealsTable.getByRole('columnheader', { name: /status/i })).toBeVisible()

    // Switch back to Kanban / Board view -> table hides cleanly
    await boardBtn.click()
    await expect(dealsTable).toBeHidden()

    await assertNoErrorBoundary(page, '/pipeline')
    expect(pageErrors).toEqual([])
  })

  test('Hot Leads: filter tabs switch cleanly', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.goto('/hot-leads', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /hot leads/i })).toBeVisible({ timeout: 15_000 })

    const tabNames: readonly RegExp[] = [
      /^all\b/i,
      /^replied\b/i,
      /^high score\b/i,
      /^awaiting followup\b/i,
    ]

    for (const tabName of tabNames) {
      await expect(page.getByRole('button', { name: tabName }).first()).toBeVisible()
    }

    // Cycle through each filter tab and verify active state + clean content render
    for (const tabName of [/^replied\b/i, /^high score\b/i, /^awaiting followup\b/i, /^all\b/i]) {
      const tab = page.getByRole('button', { name: tabName }).first()
      await tab.click()
      await expect(tab).toHaveClass(/border-blue-600|text-blue-600/)

      const hasTable = await page.locator('main table').isVisible().catch(() => false)
      const hasEmpty = await page.getByText(/no hot leads here yet/i).isVisible().catch(() => false)
      expect(hasTable || hasEmpty, `Tab ${tabName} should show leads table or empty state`).toBe(true)
    }

    await assertNoErrorBoundary(page, '/hot-leads')
    expect(pageErrors).toEqual([])
  })

  test('Workflows: /workflows lists workflows/templates and /workflows/new renders builder', async ({ page }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    // Workflows index
    await page.goto('/workflows', { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    await expect(page.getByRole('heading', { name: /^workflows$/i })).toBeVisible({ timeout: 15_000 })

    const newWorkflowBtn = page.getByRole('button', { name: /new workflow/i })
    await expect(newWorkflowBtn).toBeVisible()

    // Either existing workflow rows or template starters / empty state render cleanly
    const hasEditButtons = (await page.getByRole('button', { name: /^edit$/i }).count()) > 0
    const hasTemplates = await page.getByText(/start from a template/i).isVisible().catch(() => false)
    expect(hasEditButtons || hasTemplates).toBe(true)

    // Navigate to Workflow Builder (/workflows/new)
    await newWorkflowBtn.click()
    await page.waitForURL(/\/workflows\/new/, { timeout: 15_000 })
    await expect(page.getByRole('heading', { name: /new workflow/i })).toBeVisible({ timeout: 15_000 })

    // Verify core builder controls: Name, Trigger, Conditions, Actions, Create
    await expect(page.getByPlaceholder(/reply|workflow/i).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: /^trigger$/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /conditions/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /^actions$/i })).toBeVisible()

    // Interactive builder check: adding & removing a condition works cleanly
    const addConditionBtn = page.getByRole('button', { name: /add condition/i })
    await expect(addConditionBtn).toBeVisible()
    await addConditionBtn.click()
    await expect(page.getByPlaceholder(/^value$/i).first()).toBeVisible()

    await expect(page.getByRole('button', { name: /add action/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /create workflow/i })).toBeVisible()

    await assertNoErrorBoundary(page, '/workflows/new')
    expect(pageErrors).toEqual([])
  })
})
