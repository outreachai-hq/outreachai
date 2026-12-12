import { test, expect, type Page } from '@playwright/test'
import { login, TEST_PASSWORD } from '../helpers'

const SITE_ORIGIN = 'https://outreachai.in'

const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ClaudeBot',
  'PerplexityBot',
  'Google-Extended',
] as const

const SITEMAP_EXPECTED_PATHS = [
  'https://outreachai.in',
  '/features',
  '/about',
  '/vs/lemlist',
  '/vs/hubspot',
  '/download-extension',
  '/ai-context',
  '/llms.txt',
] as const

const SEO_PUBLIC_ROUTES = [
  '/',
  '/features',
  '/about',
  '/download-extension',
  '/vs/lemlist',
  '/vs/hubspot',
] as const

const MOBILE_PUBLIC_ROUTES = [
  '/',
  '/features',
  '/about',
  '/download-extension',
  '/vs/lemlist',
  '/vs/hubspot',
  '/login',
  '/signup',
] as const

interface AuthRouteSpec {
  path: string
  hasAppShell: boolean
}

const MOBILE_AUTH_ROUTES: AuthRouteSpec[] = [
  { path: '/dashboard',      hasAppShell: true },
  { path: '/campaigns',      hasAppShell: true },
  { path: '/campaigns/new',  hasAppShell: true },
  { path: '/sequences',      hasAppShell: true },
  { path: '/outreach-queue', hasAppShell: true },
  { path: '/inbox',          hasAppShell: true },
  { path: '/leads',          hasAppShell: true },
  { path: '/contacts',       hasAppShell: true },
  { path: '/pipeline',       hasAppShell: true },
  { path: '/settings',       hasAppShell: true },
  { path: '/onboarding',     hasAppShell: false },
]

const EXPECTED_SCHEMA_TYPES = new Set([
  'Organization',
  'SoftwareApplication',
  'FAQPage',
  'BreadcrumbList',
])

/**
 * Parse robots.txt into user-agent rule groups (supports both grouped
 * multi-User-Agent blocks and per-bot blocks as emitted by Next.js).
 */
function parseRobotsGroups(text: string): Array<{
  agents: string[]
  allows: string[]
  disallows: string[]
}> {
  const groups: Array<{ agents: string[]; allows: string[]; disallows: string[] }> = []
  let current: { agents: string[]; allows: string[]; disallows: string[] } | null = null
  let sawRule = false

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) {
      sawRule = false
      current = null
      continue
    }
    const sep = line.indexOf(':')
    if (sep === -1) continue
    const key = line.slice(0, sep).trim().toLowerCase()
    const value = line.slice(sep + 1).trim()

    if (key === 'user-agent') {
      if (!current || sawRule) {
        current = { agents: [], allows: [], disallows: [] }
        groups.push(current)
        sawRule = false
      }
      current.agents.push(value)
    } else if (key === 'allow' && current) {
      current.allows.push(value)
      sawRule = true
    } else if (key === 'disallow' && current) {
      current.disallows.push(value)
      sawRule = true
    }
  }

  return groups
}

/** Recursively extract all `@type` values from a parsed JSON-LD object/array/@graph. */
function collectSchemaTypes(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaTypes(item, out)
    return
  }
  const obj = node as Record<string, unknown>
  const t = obj['@type']
  if (typeof t === 'string') {
    out.add(t)
  } else if (Array.isArray(t)) {
    for (const entry of t) {
      if (typeof entry === 'string') out.add(entry)
    }
  }
  if (Array.isArray(obj['@graph'])) {
    collectSchemaTypes(obj['@graph'], out)
  }
}

async function assertNoHorizontalOverflow(page: Page, route: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${route}: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`
  ).toBeLessThanOrEqual(metrics.innerWidth + 2)
}

// ---------------------------------------------------------------------------
// 1. SEO / GEO / AEO Crawlability & Artifacts (no login required)
// ---------------------------------------------------------------------------

test.describe('SEO / GEO / AEO Crawlability & Artifacts', () => {
  test('GET /robots.txt allows AI crawlers and advertises sitemap', async ({ request }) => {
    const res = await request.get('/robots.txt')
    expect(res.status(), 'GET /robots.txt should return 200').toBe(200)

    const body = await res.text()
    expect(body).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`)

    const groups = parseRobotsGroups(body)
    for (const bot of AI_CRAWLERS) {
      const botGroups = groups.filter((g) =>
        g.agents.some((a) => a.toLowerCase() === bot.toLowerCase())
      )
      expect(
        botGroups.length,
        `robots.txt should explicitly configure User-Agent: ${bot}`
      ).toBeGreaterThan(0)

      const explicitlyAllowsRoot = botGroups.some((g) =>
        g.allows.some((p) => p === '/' || p === '/*')
      )
      expect(
        explicitlyAllowsRoot,
        `robots.txt should explicitly Allow: / for ${bot}`
      ).toBe(true)
    }
  })

  test('GET /sitemap.xml returns valid XML with key public & AEO URLs', async ({ request }) => {
    const res = await request.get('/sitemap.xml')
    expect(res.status(), 'GET /sitemap.xml should return 200').toBe(200)

    const contentType = res.headers()['content-type'] ?? ''
    expect(contentType).toMatch(/xml/i)

    const xml = await res.text()
    expect(xml).toContain('<urlset')
    expect(xml).toContain('<loc>')

    for (const expected of SITEMAP_EXPECTED_PATHS) {
      expect(
        xml,
        `sitemap.xml should include "${expected}"`
      ).toContain(expected)
    }
  })

  test('GET /llms.txt and /llms-full.txt return structured product & FAQ content', async ({ request }) => {
    for (const path of ['/llms.txt', '/llms-full.txt']) {
      const res = await request.get(path)
      expect(res.status(), `GET ${path} should return 200`).toBe(200)

      const text = (await res.text()).trim()
      expect(text.length, `${path} should have substantive content`).toBeGreaterThan(200)
      expect(text, `${path} should identify OutreachAI`).toMatch(/OutreachAI/i)
      expect(
        text,
        `${path} should include structured markdown headings`
      ).toMatch(/^#{1,3}\s+/m)
      expect(
        text,
        `${path} should include FAQ or Q&A guidance`
      ).toMatch(/faq|frequently asked|q:|question/i)
    }
  })

  test('GET /manifest.webmanifest returns valid standalone PWA manifest', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest')
    expect(res.status(), 'GET /manifest.webmanifest should return 200').toBe(200)

    const manifest = (await res.json()) as Record<string, unknown>
    expect(typeof manifest.name).toBe('string')
    expect((manifest.name as string).length).toBeGreaterThan(0)
    expect(typeof manifest.start_url).toBe('string')
    expect((manifest.start_url as string).length).toBeGreaterThan(0)
    expect(manifest.display).toBe('standalone')
  })
})

// ---------------------------------------------------------------------------
// 2. On-page SEO / GEO / AEO Tags & JSON-LD (no login required)
// ---------------------------------------------------------------------------

test.describe('On-page SEO / GEO / AEO Tags & JSON-LD', () => {
  for (const route of SEO_PUBLIC_ROUTES) {
    test(`${route} renders canonical, viewport, geo, social meta, and valid JSON-LD`, async ({ page }) => {
      const res = await page.goto(route, { waitUntil: 'domcontentloaded' })
      expect(res?.status(), `Expected 200 on ${route}`).toBe(200)

      // Canonical URL
      const canonical = await page.locator('link[rel="canonical"]').first().getAttribute('href')
      expect(canonical, `Missing <link rel="canonical"> on ${route}`).toBeTruthy()
      expect(
        canonical!,
        `Canonical on ${route} should start with ${SITE_ORIGIN}`
      ).toMatch(new RegExp(`^${SITE_ORIGIN.replace(/\./g, '\\.')}(/.*)?$`))

      // Mobile viewport meta
      const viewport = await page.locator('meta[name="viewport"]').first().getAttribute('content')
      expect(viewport, `Missing <meta name="viewport"> on ${route}`).toBeTruthy()
      expect(viewport!).toContain('width=device-width')

      // GEO meta
      const geoRegion = await page.locator('meta[name="geo.region"]').first().getAttribute('content')
      expect(geoRegion, `Missing <meta name="geo.region"> on ${route}`).toBeTruthy()

      // OpenGraph & Twitter card meta
      const ogTitle = await page.locator('meta[property="og:title"]').first().getAttribute('content')
      const ogDesc = await page.locator('meta[property="og:description"]').first().getAttribute('content')
      const twitterCard = await page.locator('meta[name="twitter:card"]').first().getAttribute('content')

      expect(ogTitle, `Missing og:title on ${route}`).toBeTruthy()
      expect(ogDesc, `Missing og:description on ${route}`).toBeTruthy()
      expect(twitterCard, `Missing twitter:card on ${route}`).toBeTruthy()

      // JSON-LD structured data blocks
      const rawBlocks = await page
        .locator('script[type="application/ld+json"]')
        .allTextContents()

      expect(
        rawBlocks.length,
        `Expected at least one JSON-LD block on ${route}`
      ).toBeGreaterThan(0)

      const foundTypes = new Set<string>()
      for (const raw of rawBlocks) {
        const parsed: unknown = JSON.parse(raw)
        expect(parsed, `Invalid JSON-LD payload on ${route}`).toBeTruthy()
        collectSchemaTypes(parsed, foundTypes)
      }

      const matched = [...foundTypes].filter((t) => EXPECTED_SCHEMA_TYPES.has(t))
      expect(
        matched.length,
        `Expected JSON-LD on ${route} to contain one of [${[...EXPECTED_SCHEMA_TYPES].join(', ')}], found [${[...foundTypes].join(', ')}]`
      ).toBeGreaterThan(0)
    })
  }
})

// ---------------------------------------------------------------------------
// 3. Mobile-Friendly UX & Zero Horizontal Overflow — Public Pages (375×812)
// ---------------------------------------------------------------------------

test.describe('Mobile UX & Zero Horizontal Overflow — Public Pages (375x812)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const route of MOBILE_PUBLIC_ROUTES) {
    test(`${route} fits 375x812 with zero horizontal overflow and no page errors`, async ({ page }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (err) => pageErrors.push(err.message))

      const res = await page.goto(route, { waitUntil: 'networkidle' })
      expect(res?.status(), `Expected HTTP 200 on ${route}`).toBe(200)

      await assertNoHorizontalOverflow(page, route)
      expect(pageErrors, `Uncaught pageerror(s) on ${route}`).toEqual([])
    })
  }
})

// ---------------------------------------------------------------------------
// 4. Mobile-Friendly UX & Shell Checks — Authenticated Pages (390×844)
// ---------------------------------------------------------------------------

test.describe('Mobile UX & Shell Polish — Authenticated Pages (390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('authenticated routes have zero overflow, visible MobileBottomNav, and non-overlapping Help button', async ({ page }) => {
    test.skip(!TEST_PASSWORD, 'TEST_USER_PASSWORD is not set — skipping authenticated mobile checks')
    test.setTimeout(180_000)

    await login(page)

    let helpOverlapChecks = 0

    for (const { path, hasAppShell } of MOBILE_AUTH_ROUTES) {
      const pageErrors: string[] = []
      const onError = (err: Error) => pageErrors.push(err.message)
      page.on('pageerror', onError)

      try {
        const res = await page.goto(path, { waitUntil: 'domcontentloaded' })
        expect(res?.status(), `Expected HTTP < 500 on ${path}`).toBeLessThan(500)

        // Wait briefly for client hydration & async layout settling
        await page.waitForLoadState('networkidle').catch(() => {})

        await assertNoHorizontalOverflow(page, path)

        if (hasAppShell) {
          const bottomNav = page.getByTestId('mobile-bottom-nav')
          await expect(
            bottomNav,
            `MobileBottomNav should be visible on ${path} at 390x844`
          ).toBeVisible()

          const navBox = await bottomNav.boundingBox()
          expect(navBox, `MobileBottomNav boundingBox missing on ${path}`).not.toBeNull()

          // Verify floating '?' Help button (when present on the page) does not overlap MobileBottomNav
          const helpBtn = page.getByTestId('help-panel-trigger')
          if ((await helpBtn.count()) > 0 && (await helpBtn.first().isVisible())) {
            const helpBox = await helpBtn.first().boundingBox()
            expect(helpBox, `Help button boundingBox missing on ${path}`).not.toBeNull()
            expect(
              helpBox!.y + helpBox!.height,
              `Help button overlaps MobileBottomNav on ${path}: helpBottom=${helpBox!.y + helpBox!.height}, navTop=${navBox!.y}`
            ).toBeLessThanOrEqual(navBox!.y + 1)
            helpOverlapChecks += 1
          }
        }

        expect(pageErrors, `Uncaught pageerror(s) on ${path}`).toEqual([])
      } finally {
        page.off('pageerror', onError)
      }
    }

    expect(
      helpOverlapChecks,
      'Expected floating Help button overlap check to run on at least one authenticated page'
    ).toBeGreaterThan(0)
  })
})
