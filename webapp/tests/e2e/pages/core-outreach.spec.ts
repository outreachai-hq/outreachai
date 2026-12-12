import { test, expect, type Page, type Response } from '@playwright/test'
import { login, TEST_PASSWORD } from '../helpers'

// ---------------------------------------------------------------------------
// Shared page-health instrumentation
// ---------------------------------------------------------------------------

interface PageHealthTracker {
  pageErrors: string[]
  serverErrors: string[]
  assertHealthy: (route: string, response?: Response | null) => Promise<void>
}

const NEXT_ERROR_BOUNDARY_RE =
  /application error:\s*a client-side exception|internal server error|this page could not be found|404\s*:\s*this page could not be found/i

function trackPageHealth(page: Page): PageHealthTracker {
  const pageErrors: string[] = []
  const serverErrors: string[] = []

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  async function assertHealthy(route: string, response?: Response | null) {
    if (response !== undefined) {
      expect(response, `Expected HTTP response for ${route}`).not.toBeNull()
      const status = response!.status()
      expect(status, `Expected HTTP status < 500 on ${route}, got ${status}`).toBeLessThan(500)
      expect(status, `Expected non-404 status on ${route}, got ${status}`).not.toBe(404)
    }

    const bodyText = (await page.locator('body').innerText()).trim()
    expect(bodyText.length, `Expected non-blank page body on ${route}`).toBeGreaterThan(10)
    expect(bodyText, `Unexpected Next.js error boundary on ${route}`).not.toMatch(NEXT_ERROR_BOUNDARY_RE)

    expect(pageErrors, `Uncaught pageerror(s) on ${route}`).toEqual([])
    expect(serverErrors, `HTTP 5xx network response(s) on ${route}`).toEqual([])
  }

  return { pageErrors, serverErrors, assertHealthy }
}

// ---------------------------------------------------------------------------
// Core outreach routes smoke matrix
// ---------------------------------------------------------------------------

interface CoreRouteSpec {
  path: string
  headingMatcher: RegExp
  /** Onboarding uses a standalone wizard without AppShell */
  hasShell: boolean
}

const CORE_OUTREACH_PAGES: CoreRouteSpec[] = [
  { path: '/dashboard',      headingMatcher: /welcome back/i,                                     hasShell: true },
  { path: '/onboarding',     headingMatcher: /what are you looking to achieve|your goals/i,       hasShell: false },
  { path: '/campaigns',      headingMatcher: /^campaigns$/i,                                      hasShell: true },
  { path: '/campaigns/new',  headingMatcher: /new campaign|create.*campaign/i,                    hasShell: true },
  { path: '/sequences',      headingMatcher: /^sequences$/i,                                      hasShell: true },
  { path: '/outreach-queue', headingMatcher: /outreach queue/i,                                   hasShell: true },
  { path: '/inbox',          headingMatcher: /^inbox$/i,                                          hasShell: true },
  { path: '/templates',      headingMatcher: /^templates$/i,                                      hasShell: true },
  { path: '/email',          headingMatcher: /email outreach/i,                                   hasShell: true },
  { path: '/agent',          headingMatcher: /ai agent|set up your ai provider/i,                 hasShell: true },
]

// ---------------------------------------------------------------------------
// Authenticated Core Outreach E2E Suite
// ---------------------------------------------------------------------------

test.describe('Core Outreach — Authenticated Pages & UX Flows', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!TEST_PASSWORD, 'Set TEST_USER_PASSWORD to run authenticated E2E tests')
    await login(page)
  })

  // -------------------------------------------------------------------------
  // 1. Page smoke coverage across all 10 core outreach routes
  // -------------------------------------------------------------------------
  test.describe('Page load & health checks', () => {
    for (const spec of CORE_OUTREACH_PAGES) {
      test(`loads ${spec.path} without errors and displays heading/shell`, async ({ page }) => {
        const health = trackPageHealth(page)

        const response = await page.goto(spec.path, { waitUntil: 'domcontentloaded' })
        await page.waitForLoadState('networkidle').catch(() => {})

        // Should stay authenticated (never bounced back to /login)
        await expect(page).not.toHaveURL(/\/login/)

        if (spec.hasShell) {
          await expect(page.locator('header').first()).toBeVisible({ timeout: 10_000 })
          await expect(page.locator('main').first()).toBeVisible({ timeout: 10_000 })
        }

        const heading = page.getByRole('heading', { name: spec.headingMatcher }).first()
        await expect(heading).toBeVisible({ timeout: 12_000 })

        await health.assertHealthy(spec.path, response)
      })
    }
  })

  // -------------------------------------------------------------------------
  // 2. Shell & Command Palette + Quick Create Menu
  // -------------------------------------------------------------------------
  test.describe('Shell & Command Palette', () => {
    test('Ctrl+K opens Command Palette, filters results for "Templates", and Escape closes it', async ({ page }) => {
      const health = trackPageHealth(page)

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
      await expect(page.locator('header').first()).toBeVisible({ timeout: 10_000 })

      // Open via Ctrl+K keyboard shortcut
      await page.keyboard.press('Control+k')

      const dialog = page.getByRole('dialog', { name: /command palette/i })
      await expect(dialog).toBeVisible({ timeout: 8_000 })

      const searchInput = dialog.getByPlaceholder(/jump to any page or action/i)
      await expect(searchInput).toBeVisible()

      // Filter by typing "Templates"
      await searchInput.fill('Templates')
      await expect(dialog.getByRole('button', { name: /templates/i }).first()).toBeVisible()
      await expect(dialog.getByRole('button', { name: /home \/ dashboard/i })).toHaveCount(0)

      // Close with Escape
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible({ timeout: 5_000 })

      // Also verify TopBar Search button opens the Command Palette
      const topBarSearchBtn = page.locator('header button[title*="Quick jump"]').or(
        page.locator('header').getByRole('button', { name: /search/i })
      )
      await expect(topBarSearchBtn.first()).toBeVisible()
      await topBarSearchBtn.first().click()
      await expect(dialog).toBeVisible({ timeout: 5_000 })
      await page.keyboard.press('Escape')
      await expect(dialog).not.toBeVisible({ timeout: 5_000 })

      await health.assertHealthy('/dashboard')
    })

    test('TopBar + Create menu renders quick-create links including /campaigns/new', async ({ page }) => {
      const health = trackPageHealth(page)

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
      await expect(page.locator('header').first()).toBeVisible({ timeout: 10_000 })

      const createBtn = page.locator('header button[title="Quick create"]').or(
        page.locator('header').getByRole('button', { name: /create/i })
      )
      await expect(createBtn.first()).toBeVisible()
      await createBtn.first().click()

      const newCampaignLink = page.locator('header a[href="/campaigns/new"]')
      await expect(newCampaignLink).toBeVisible({ timeout: 5_000 })
      await expect(newCampaignLink).toContainText(/new campaign/i)

      await health.assertHealthy('/dashboard')
    })
  })

  // -------------------------------------------------------------------------
  // 3. Dashboard → New Campaign flow
  // -------------------------------------------------------------------------
  test.describe('Dashboard → New Campaign', () => {
    test('clicking "New campaign" navigates to /campaigns/new without 404/bounce and shows creation form', async ({ page }) => {
      const health = trackPageHealth(page)

      await page.goto('/dashboard', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible({ timeout: 10_000 })

      const newCampaignLink = page.getByRole('link', { name: /new campaign/i }).first()
      await expect(newCampaignLink).toBeVisible()
      await newCampaignLink.click()

      await page.waitForURL(/\/campaigns\/new/, { timeout: 12_000 })
      await page.waitForLoadState('networkidle').catch(() => {})

      // Confirm no redirect bounce away from /campaigns/new
      await expect(page).toHaveURL(/\/campaigns\/new/)

      // Creation heading & form controls are rendered
      await expect(
        page.getByRole('heading', { name: /new campaign|create.*campaign/i }).first()
      ).toBeVisible({ timeout: 10_000 })

      const form = page.locator('main form').first()
      await expect(form).toBeVisible({ timeout: 10_000 })
      await expect(form.locator('input[type="text"], input:not([type])').first()).toBeVisible()
      await expect(
        form.getByRole('button', { name: /create|launch|continue|save/i }).first()
      ).toBeVisible()

      await health.assertHealthy('/campaigns/new')
    })
  })

  // -------------------------------------------------------------------------
  // 4. Campaigns page UX flows
  // -------------------------------------------------------------------------
  test.describe('Campaigns', () => {
    test('renders real reply metrics (no mocked "(est.)"), working filter tabs, and grid/list view toggle', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/campaigns', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})
      await expect(page.getByRole('heading', { name: /^campaigns$/i })).toBeVisible({ timeout: 10_000 })

      // Must NOT render mocked "(est.)" reply counts
      await expect(page.getByText('(est.)')).toHaveCount(0)

      // Status filter tabs should all be visible and clickable
      for (const tabLabel of ['All', 'Active', 'Draft', 'Paused', 'Completed']) {
        const tabBtn = page.getByRole('button', { name: new RegExp(`^${tabLabel}(\\s*\\d+)?$`, 'i') }).first()
        await expect(tabBtn).toBeVisible()
        await tabBtn.click()
      }
      // Return to All tab
      await page.getByRole('button', { name: /^all(\s*\d+)?$/i }).first().click()

      // Grid / List view toggle
      const listViewBtn = page.locator('button[title="List view"]')
      const gridViewBtn = page.locator('button[title="Grid view"]')
      await expect(listViewBtn).toBeVisible()
      await expect(gridViewBtn).toBeVisible()

      await listViewBtn.click()
      // If campaigns exist, list view renders a <table> and still has zero "(est.)" text
      const hasCampaigns = (await page.getByText(/no campaigns yet/i).count()) === 0
      if (hasCampaigns) {
        await expect(page.locator('main table')).toBeVisible({ timeout: 5_000 })
      }
      await expect(page.getByText('(est.)')).toHaveCount(0)

      await gridViewBtn.click()
      if (hasCampaigns) {
        await expect(page.locator('main table')).toHaveCount(0)
      }

      await health.assertHealthy('/campaigns', response)
    })
  })

  // -------------------------------------------------------------------------
  // 5. Sequences page UX flows
  // -------------------------------------------------------------------------
  test.describe('Sequences', () => {
    test('renders heading, opens "New Sequence" form cleanly, and exposes "Launch as Campaign" on cards when present', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/sequences', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      await expect(page.getByRole('heading', { name: /^sequences$/i })).toBeVisible({ timeout: 10_000 })

      // Open New Sequence form
      const newSeqBtn = page.getByRole('button', { name: /new sequence/i })
      await expect(newSeqBtn).toBeVisible()
      await newSeqBtn.click()

      await expect(page.getByRole('heading', { name: /new sequence/i })).toBeVisible({ timeout: 5_000 })
      await expect(page.getByPlaceholder(/saas founders|sequence/i).first()).toBeVisible()
      await expect(page.getByRole('button', { name: /add step/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /create sequence/i })).toBeVisible()

      // Cancel form cleanly
      await page.getByRole('button', { name: /^cancel$/i }).click()
      await expect(page.getByRole('heading', { name: /new sequence/i })).toHaveCount(0)

      // When sequence cards are present, verify "Launch as Campaign" link/action is exposed
      const hasSequences = (await page.getByText(/no sequences yet/i).count()) === 0
      if (hasSequences) {
        const launchAction = page
          .getByRole('link', { name: /launch as campaign/i })
          .or(page.getByRole('button', { name: /launch as campaign/i }))
        await expect(launchAction.first()).toBeVisible({ timeout: 5_000 })
      }

      await health.assertHealthy('/sequences', response)
    })
  })

  // -------------------------------------------------------------------------
  // 6. Outreach Queue UX flows
  // -------------------------------------------------------------------------
  test.describe('Outreach Queue', () => {
    test('renders status tabs, channel filters, and accurate Help panel', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/outreach-queue', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      await expect(page.getByRole('heading', { name: /outreach queue/i })).toBeVisible({ timeout: 10_000 })

      // Status filter tabs: Pending, Sent, Rejected
      for (const statusLabel of ['Pending', 'Sent', 'Rejected']) {
        const btn = page.getByRole('button', { name: new RegExp(`^${statusLabel}$`, 'i') })
        await expect(btn).toBeVisible()
        await btn.click()
      }
      await page.getByRole('button', { name: /^pending$/i }).click()

      // Channel filters: All, Email, LinkedIn
      for (const channelLabel of ['All', 'Email', 'LinkedIn']) {
        const btn = page.getByRole('button', { name: new RegExp(`^${channelLabel}$`, 'i') })
        await expect(btn).toBeVisible()
        await btn.click()
      }
      await page.getByRole('button', { name: /^all$/i }).click()

      // Help panel opens and describes the Outreach Queue accurately (drafts / review / approve)
      const helpBtn = page.locator('button[title="How does this work?"]')
      await expect(helpBtn).toBeVisible()
      await helpBtn.click()

      await expect(page.getByText(/how it works/i)).toBeVisible({ timeout: 5_000 })
      await expect(
        page.getByText(/draft|review|approve|reject/i).first()
      ).toBeVisible({ timeout: 5_000 })

      // Close Help panel via Escape
      await page.keyboard.press('Escape')

      await health.assertHealthy('/outreach-queue', response)
    })
  })

  // -------------------------------------------------------------------------
  // 7. Inbox UX flows
  // -------------------------------------------------------------------------
  test.describe('Inbox', () => {
    test('renders status tabs (Open, Done, All), channel tabs (All, LinkedIn, Email, WhatsApp), and search input', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/inbox', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      await expect(page.getByRole('heading', { name: /^inbox$/i })).toBeVisible({ timeout: 10_000 })

      // Status filter tabs: Open, Done, All
      await expect(page.getByRole('button', { name: /^open$/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /^done$/i })).toBeVisible()

      // Both status and channel filter bars include an "All" tab
      const allButtons = page.getByRole('button', { name: /^all$/i })
      expect(await allButtons.count()).toBeGreaterThanOrEqual(2)

      // Channel filter tabs: LinkedIn, Email, WhatsApp
      await expect(page.getByRole('button', { name: /^linkedin$/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /^email$/i })).toBeVisible()
      await expect(page.getByRole('button', { name: /^whatsapp$/i })).toBeVisible()

      // Toggle through status and channel filters
      await page.getByRole('button', { name: /^done$/i }).click()
      await page.getByRole('button', { name: /^open$/i }).click()
      await page.getByRole('button', { name: /^email$/i }).click()
      await page.getByRole('button', { name: /^linkedin$/i }).click()
      await page.getByRole('button', { name: /^whatsapp$/i }).click()

      // Search input
      const searchInput = page.getByPlaceholder(/search conversations/i)
      await expect(searchInput).toBeVisible()
      await searchInput.fill('test query')
      await expect(searchInput).toHaveValue('test query')
      await searchInput.fill('')

      await health.assertHealthy('/inbox', response)
    })
  })

  // -------------------------------------------------------------------------
  // 8. Onboarding 4-step wizard
  // -------------------------------------------------------------------------
  test.describe('Onboarding wizard', () => {
    test('renders 4-step wizard with SMTP presets on Step 2 and navigates cleanly across all 4 steps', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/onboarding', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      // Step 1: Your goals
      await expect(page.getByText(/step 1 of 4/i)).toBeVisible({ timeout: 10_000 })
      await expect(page.getByText(/your goals/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /send email campaigns/i })).toBeVisible()

      await page.getByRole('button', { name: /^continue$/i }).click()

      // Step 2: Connect email + SMTP presets
      await expect(page.getByText(/step 2 of 4/i)).toBeVisible({ timeout: 8_000 })
      await expect(page.getByText(/connect email/i).first()).toBeVisible()
      await expect(page.getByPlaceholder(/smtp\.gmail\.com/i)).toBeVisible()

      // Verify SMTP preset buttons on Step 2 (e.g. Gmail, Outlook/Microsoft, Custom)
      const gmailPreset = page.getByRole('button', { name: /gmail/i }).first()
      const outlookPreset = page.getByRole('button', { name: /outlook|office 365|microsoft/i }).first()
      await expect(gmailPreset).toBeVisible({ timeout: 5_000 })
      await expect(outlookPreset).toBeVisible({ timeout: 5_000 })

      // Clicking a preset populates SMTP host without error
      await gmailPreset.click()
      await expect(page.getByPlaceholder(/smtp\.gmail\.com/i)).toHaveValue(/gmail/i)

      // Advance to Step 3: First sequence
      await page.getByRole('button', { name: /skip for now/i }).click()
      await expect(page.getByText(/step 3 of 4/i)).toBeVisible({ timeout: 8_000 })
      await expect(page.getByText(/first sequence/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /email outreach/i })).toBeVisible()

      // Advance to Step 4: Add leads
      await page.getByRole('button', { name: /skip/i }).click()
      await expect(page.getByText(/step 4 of 4/i)).toBeVisible({ timeout: 8_000 })
      await expect(page.getByText(/add leads/i)).toBeVisible()
      await expect(page.getByRole('button', { name: /go to dashboard/i })).toBeVisible()

      await health.assertHealthy('/onboarding', response)
    })
  })

  // -------------------------------------------------------------------------
  // 9. AI Agent (chat interface or NoAiProviderGate)
  // -------------------------------------------------------------------------
  test.describe('AI Agent', () => {
    test('renders either the chat interface or NoAiProviderGate cleanly without errors', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/agent', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      const chatHeading = page.getByRole('heading', { name: /^ai agent$/i })
      const gateHeading = page.getByRole('heading', { name: /set up your ai provider first/i })

      await expect(chatHeading.or(gateHeading).first()).toBeVisible({ timeout: 12_000 })

      if (await chatHeading.isVisible()) {
        await expect(page.getByPlaceholder(/ask me to write/i)).toBeVisible()
        await expect(page.getByRole('button', { name: /new chat/i })).toBeVisible()
      } else {
        await expect(gateHeading).toBeVisible()
        await expect(page.getByRole('button', { name: /go to settings/i })).toBeVisible()
      }

      await health.assertHealthy('/agent', response)
    })
  })

  // -------------------------------------------------------------------------
  // 10. Templates & Email interactive sanity
  // -------------------------------------------------------------------------
  test.describe('Templates & Email Outreach', () => {
    test('/templates opens and closes New Template form cleanly', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/templates', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      await expect(page.getByRole('heading', { name: /^templates$/i })).toBeVisible({ timeout: 10_000 })
      await page.getByRole('button', { name: /new template/i }).click()
      await expect(page.getByRole('heading', { name: /new template/i })).toBeVisible({ timeout: 5_000 })
      await page.getByRole('button', { name: /^cancel$/i }).click()

      await health.assertHealthy('/templates', response)
    })

    test('/email renders stats and opens Compose Email modal cleanly', async ({ page }) => {
      const health = trackPageHealth(page)

      const response = await page.goto('/email', { waitUntil: 'domcontentloaded' })
      await page.waitForLoadState('networkidle').catch(() => {})

      await expect(page.getByRole('heading', { name: /email outreach/i })).toBeVisible({ timeout: 10_000 })
      await expect(page.getByRole('button', { name: /compose email/i })).toBeVisible()
      await page.getByRole('button', { name: /compose email/i }).click()
      await expect(page.getByRole('heading', { name: /compose email/i })).toBeVisible({ timeout: 5_000 })
      await page.getByRole('button', { name: /^cancel$/i }).click()

      await health.assertHealthy('/email', response)
    })
  })
})
