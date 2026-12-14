import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const SCREENSHOT_DIR = path.resolve(
  __dirname,
  '../../../../docs/pr-screenshots/engineering-blog',
)
const SHOULD_CAPTURE = process.env.CAPTURE_PR_SCREENSHOTS === '1'

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SHOULD_CAPTURE) return
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false })
}

test.describe('Engineering & Open-Source Architecture Blog (/blog)', () => {
  test.setTimeout(60_000)

  test('1. Landing nav -> /blog: renders interactive 5-Layer Architecture Explorer & Good First Issues', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    await page.goto('/')
    const navLink = page.getByRole('link', { name: /^engineering$/i }).first()
    await expect(navLink).toBeVisible()
    await navLink.click()

    await expect(page).toHaveURL(/\/blog$/, { timeout: 15_000 })
    await expect(
      page.getByRole('heading', { name: /inside the architecture of/i }),
    ).toBeVisible()
    await expect(page.getByText(/100% open source · apache-2\.0 license/i)).toBeVisible()

    await maybeShot(page, '01-engineering-blog-hero.png')

    // Scroll to Interactive 5-Layer System Stack & click Layer 02 and Layer 04
    const explorerHeading = page.getByRole('heading', {
      name: /how outreachai works under the hood/i,
    })
    await explorerHeading.scrollIntoViewIfNeeded()

    await page.getByRole('button', { name: /neon postgresql command bus/i }).click()
    await expect(page.getByText(/acquirePhoneSocketLease/)).toBeVisible()

    await page.getByRole('button', { name: /booked ai sales agent fsm/i }).click()
    await expect(page.getByText(/REPLY_CLASSIFIED/)).toBeVisible()

    await maybeShot(page, '02-interactive-architecture-explorer.png')

    // Verify Open-Source Contributor Roadmap & Good First Issues
    const ossHeading = page.getByRole('heading', {
      name: /build with us: high-impact engineering tracks/i,
    })
    await ossHeading.scrollIntoViewIfNeeded()
    await expect(page.getByText('Good First Issue').first()).toBeVisible()
    await expect(page.getByText(/buying-committee multi-threading graph/i)).toBeVisible()

    await maybeShot(page, '03-open-source-contributor-tracks.png')
    expect(pageErrors).toEqual([])
  })

  test('2. Deep-dive architecture article (/blog/[slug]): renders diagrams, code, source links & next-post nav', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    const res = await page.goto(
      '/blog/serverless-whatsapp-baileys-postgres-command-bus',
    )
    expect(res?.status()).toBe(200)

    await expect(
      page.getByRole('heading', {
        name: /running stateful whatsapp websockets across stateless vercel lambdas/i,
      }),
    ).toBeVisible()
    await expect(page.getByText(/tl;dr — key architectural takeaways/i)).toBeVisible()
    await expect(page.getByText(/architecture topology/i)).toBeVisible()
    await expect(page.getByRole('link', { name: /webapp\/lib\/whatsapp\/workerBus\.ts/i })).toBeVisible()

    await maybeShot(page, '04-architecture-deep-dive-article.png')

    // Navigate to next engineering post via bottom link
    await page.getByRole('link', { name: /designing an outcome-priced ai sales agent/i }).click()
    await expect(page).toHaveURL(
      /\/blog\/outcome-based-ai-sales-agent-state-machine-stripe-meters/,
    )
    expect(pageErrors).toEqual([])
  })

  test('3. RSS feed (/blog/rss.xml), sitemap (/sitemap.xml) & mobile viewport (390×844) overflow check', async ({
    page,
    request,
  }) => {
    const rssRes = await request.get('/blog/rss.xml')
    expect(rssRes.status()).toBe(200)
    expect(rssRes.headers()['content-type']).toContain('application/rss+xml')
    const rssXml = await rssRes.text()
    expect(rssXml).toContain('<rss version="2.0"')
    expect(rssXml).toContain('serverless-whatsapp-baileys-postgres-command-bus')

    const sitemapRes = await request.get('/sitemap.xml')
    expect(sitemapRes.status()).toBe(200)
    const sitemapXml = await sitemapRes.text()
    expect(sitemapXml).toContain('https://outreachai.in/blog')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/blog')
    await expect(
      page.getByRole('heading', { name: /inside the architecture of/i }),
    ).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(4)
  })

  test('4. ICP Architecture Deep-Dive (/blog/how-icp-discovery-and-scoring-works): live 100-point scoring & query sharding playground', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))

    const res = await page.goto('/blog/how-icp-discovery-and-scoring-works')
    expect(res?.status()).toBe(200)

    await expect(
      page.getByRole('heading', { name: /how our icp engine works/i }),
    ).toBeVisible()
    await expect(
      page.getByRole('heading', {
        name: /interactive icp scoring & query sharding playground/i,
      }),
    ).toBeVisible()

    // Default preset is Hot Match (CTO · Bengaluru) -> score >= 70 & HOT tier
    const scoreEl = page.getByTestId('icp-total-score')
    const tierEl = page.getByTestId('icp-tier-badge')
    await expect(tierEl).toContainText(/hot tier/i)
    const initialScore = Number(await scoreEl.innerText())
    expect(initialScore).toBeGreaterThanOrEqual(70)

    // Scroll playground into view for crisp screenshot
    await page
      .getByRole('heading', {
        name: /interactive icp scoring & query sharding playground/i,
      })
      .scrollIntoViewIfNeeded()
    await maybeShot(page, '05-icp-engine-live-playground.png')

    // Switch to Cold Mismatch preset -> verify real-time drop below 40 (COLD tier)
    await page.getByRole('button', { name: /cold mismatch/i }).click()
    await expect(tierEl).toContainText(/cold tier/i)
    const coldScore = Number(await scoreEl.innerText())
    expect(coldScore).toBeLessThan(40)

    // Verify Bengaluru & Mumbai shards appear in the live playground
    await expect(page.getByText('+ "Bengaluru"', { exact: true })).toBeVisible()
    await expect(page.getByText('+ "Mumbai"', { exact: true })).toBeVisible()

    expect(pageErrors).toEqual([])
  })
})
