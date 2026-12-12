import { expect, test } from '@playwright/test'
import { login } from './helpers'

test.describe('Booked AI Sales Agent (/booked)', () => {
  test.setTimeout(180_000)

  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('navigates via sidebar, runs wizard save, inspects run timeline, disputes outcome, and fits 400px mobile', async ({
    page,
  }) => {
    // Dismiss onboarding tour popup before clicking sidebar navigation
    const skipTour = page.getByRole('button', { name: /^skip$/i })
    if (await skipTour.isVisible({ timeout: 4_000 }).catch(() => false)) {
      await skipTour.click()
    }

    // 1. Sidebar navigation
    const navLink = page.getByRole('link', { name: /booked agent/i })
    await expect(navLink).toBeVisible()
    await navLink.click()
    await expect(page).toHaveURL('/booked', { timeout: 30_000 })
    await expect(page.getByRole('heading', { name: /booked ai sales agent/i })).toBeVisible({
      timeout: 15_000,
    })

    // 2. Balance + KPI cards visible
    await expect(page.getByText('$50.00')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Rahul Mehta')).toBeVisible({ timeout: 15_000 })

    // 3. Configure Wizard -> Save Config cleanly
    await page.getByRole('button', { name: /configure/i }).click()
    await expect(page.getByText('Configure Booked AI Sales Agent')).toBeVisible()
    await page.getByRole('button', { name: /preview sample leads/i }).click()
    await page.getByRole('button', { name: /save & launch agent/i }).click()
    await expect(page.getByText('Live Agent Stage Funnel')).toBeVisible({ timeout: 20_000 })

    // 4. Click "Run Now" button
    await page.getByRole('button', { name: /run now/i }).click()
    await expect(page.getByText(/tick complete/i)).toBeVisible({ timeout: 30_000 })

    // 5. Inspect Run timeline drawer
    await page.getByRole('button', { name: /^inspect$/i }).first().click()
    await expect(page.getByText(/event timeline/i)).toBeVisible({ timeout: 15_000 })
    await page.getByRole('button', { name: /close drawer/i }).click()

    // 6. Outcomes & Disputes tab -> dispute $2.00 charge -> balance increases by exact $2.00
    const balanceCard = page.locator('p.text-2xl.font-bold').first()
    const beforeText = (await balanceCard.textContent()) || '$0.00'
    const beforeCents = Math.round(parseFloat(beforeText.replace(/[^0-9.]/g, '')) * 100)

    await page.getByRole('button', { name: /outcomes & disputes/i }).click()
    await page
      .locator('.divide-y > div', { hasText: /positive reply — \$2\.00/i })
      .getByRole('button', { name: /dispute \/ refund/i })
      .first()
      .click()
    await expect(page.getByText(/refunded \$2\.00/i)).toBeVisible()
    const expectedDollars = `$${((beforeCents + 200) / 100).toFixed(2)}`
    await expect(page.getByText(expectedDollars)).toBeVisible()

    // 7. Mobile viewport responsiveness check at 400px width
    await page.setViewportSize({ width: 400, height: 844 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(4)

    // 8. Settings Billing & Credits section visible
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/settings#billing')
    await expect(page.getByText(/billing & credits/i).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/\$25/).first()).toBeVisible()
  })
})
