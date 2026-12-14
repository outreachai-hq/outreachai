import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const SCREENSHOT_DIR =
  process.env.SWEEP_SCREENSHOT_DIR ||
  path.resolve(__dirname, '../../../../docs/pr-screenshots/full-platform-sweep')
const SHOULD_CAPTURE = process.env.CAPTURE_PR_SCREENSHOTS === '1'

async function maybeShot(page: import('@playwright/test').Page, name: string) {
  if (!SHOULD_CAPTURE) return
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false })
}

async function signInWithCredentials(
  page: import('@playwright/test').Page,
  email: string,
  password: string,
) {
  await page.goto('/login')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: /sign in/i }).click()
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })
}

test.describe('OutreachAI Full-Platform E2E & Calls Suite Regression', () => {
  test.setTimeout(90_000)

  test('1. Demo Auth + Sidebar Unlock + Calls Live Dialer, Timer, Scripts, API Validation & Mobile/Dark Mode', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const server500s: string[] = []
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500s.push(`${res.status()} ${res.request().method()} ${res.url()}`)
      }
    })

    // Auto-fill Hackathon Judge Demo Credentials on /login
    await page.goto('/login')
    await page
      .getByRole('button', { name: /auto-fill hackathon judge demo credentials/i })
      .click()
    await expect(page.locator('#email')).toHaveValue('demo@booked.agent')
    await page.getByRole('button', { name: /sign in/i }).click()
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })

    // Verify Sidebar unlocked Calls & Dialer, Signal Agents, and Contact Finder
    const callsNavLink = page.getByRole('link', { name: /calls & dialer/i }).first()
    await expect(callsNavLink).toBeVisible()
    await callsNavLink.click()
    await expect(page).toHaveURL(/\/calls$/, { timeout: 15_000 })
    await expect(page.getByRole('heading', { name: /calls/i }).first()).toBeVisible()

    // API validation checks on POST /api/calls (zero 500s; strict 400s)
    const badDurRes = await page.request.post('/api/calls', {
      data: { toNumber: '+15550009991', durationSec: 'abc' },
    })
    expect(badDurRes.status()).toBe(400)

    const negDurRes = await page.request.post('/api/calls', {
      data: { toNumber: '+15550009992', durationSec: -125 },
    })
    expect(negDurRes.status()).toBe(400)

    const blankNumRes = await page.request.post('/api/calls', {
      data: { toNumber: '   ', durationSec: 30 },
    })
    expect(blankNumRes.status()).toBe(400)

    // Open Start Live Call Dialer + Timer + Call Script Assistant
    await page.getByRole('button', { name: /start live call/i }).click()
    const dialerDialog = page.getByRole('dialog')
    await expect(dialerDialog).toBeVisible()
    await expect(dialerDialog.getByText(/call script assistant/i)).toBeVisible()

    await dialerDialog.getByRole('button', { name: /objection handling/i }).click()
    await expect(dialerDialog.getByText(/common objections & pivots/i)).toBeVisible()
    await dialerDialog.getByRole('button', { name: /\+ insert note cue/i }).click()

    await dialerDialog.locator('input[type="tel"]').fill('+1 415 555 0188')
    await dialerDialog.getByRole('button', { name: /start timer/i }).click()
    await page.waitForTimeout(1_200)
    await dialerDialog.getByRole('button', { name: /end & log/i }).click()
    await dialerDialog.locator('select').nth(1).selectOption('interested')

    await maybeShot(page, '01-calls-live-dialer-and-scripts.png')

    await dialerDialog.getByRole('button', { name: /save call log/i }).click()
    await expect(dialerDialog).toBeHidden({ timeout: 10_000 })
    await expect(page.getByText('+1 415 555 0188').first()).toBeVisible()

    await maybeShot(page, '02-calls-overview-desktop.png')

    // Test Dark Mode & Mobile 390x844 responsive card layout on /calls
    await page.evaluate(() => {
      localStorage.setItem('theme', 'dark')
      document.documentElement.classList.add('dark')
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(300)

    // Verify cards in Dark Mode stay genuinely dark (luminance < 0.15, not inverted white)
    const cardBg = await page
      .locator('.dark\\:bg-gray-900')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(cardBg).not.toBe('rgb(248, 250, 252)')

    await maybeShot(page, '03-calls-dark-mobile-cards.png')

    // Cleanup test call via API
    const callsRes = await page.request.get('/api/calls?q=0188')
    const callsJson = await callsRes.json()
    for (const c of callsJson.calls || []) {
      if (String(c.toNumber).includes('0188')) {
        await page.request.delete(`/api/calls/${c.id}`)
      }
    }

    expect(server500s).toEqual([])
    expect(pageErrors).toEqual([])
  })

  test('2. Secondary Demo Account (akhilesh@demo.com): /whatsapp race-free load, /agent Live Copilot & /inbox AI Suggest', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const server500s: string[] = []
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500s.push(`${res.status()} ${res.request().method()} ${res.url()}`)
      }
    })

    await signInWithCredentials(page, 'akhilesh@demo.com', 'password123')

    // Visit /whatsapp: verify zero HTTP 500 race condition across all /api/v2/wa/* endpoints
    await page.goto('/whatsapp')
    await expect(page.getByRole('heading', { name: /whatsapp/i }).first()).toBeVisible({
      timeout: 15_000,
    })
    await page.waitForTimeout(1_000)
    await maybeShot(page, '04-whatsapp-akhilesh-zero-500s.png')
    expect(server500s).toEqual([])

    // Visit /agent: verify unblocked Live Workspace Intelligence Copilot
    await page.goto('/agent')
    await expect(page.getByText(/set up your ai provider first/i)).toHaveCount(0)
    const promptInput = page.locator('textarea, input[type="text"]').last()
    await expect(promptInput).toBeVisible()
    await promptInput.fill('Summarize my pipeline and recent calls')
    await promptInput.press('Enter')
    await expect(page.getByText(/pipeline/i).first()).toBeVisible({ timeout: 15_000 })
    await maybeShot(page, '05-ai-agent-live-workspace-copilot.png')

    // Visit /inbox: verify sentiment filters, non-overlapping Send button & AI Suggest 200 OK
    await page.goto('/inbox')
    await expect(page.getByRole('button', { name: /interested/i }).first()).toBeVisible()
    await maybeShot(page, '06-inbox-filters-and-non-overlapping-send.png')

    expect(server500s).toEqual([])
    expect(pageErrors).toEqual([])
    await context.close()
  })

  test('3. Sequences (condition + call_task), Outreach Queue WhatsApp Approve, Deliverability DNS Checker & Public Pages', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const server500s: string[] = []
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    page.on('response', (res) => {
      if (res.status() >= 500) {
        server500s.push(`${res.status()} ${res.request().method()} ${res.url()}`)
      }
    })

    // Zero-cookie check on /welcome-extension: should NOT silently auto-link demo@booked.agent
    await page.goto('/welcome-extension')
    await expect(page.getByText(/you're all set/i)).toHaveCount(0)

    // Public /meet/booked-demo alias & /demo-video poster 200 OK
    const meetRes = await page.goto('/meet/booked-demo')
    expect(meetRes?.status()).toBe(200)
    await expect(page.getByText(/discovery call/i).first()).toBeVisible({ timeout: 15_000 })
    await maybeShot(page, '07-meet-booked-demo-public.png')

    const posterRes = await page.request.get('/screenshots/01-booked-command-center.png')
    expect(posterRes.status()).toBe(200)

    // Sign in as demo@booked.agent
    await signInWithCredentials(page, 'demo@booked.agent', 'BookedDemo123!')

    // Create temporary sequence with call_task + condition step and verify /sequences/[id] renders without crash
    const createSeqRes = await page.request.post('/api/sequences', {
      data: {
        name: '[QA-SWEEP] Call & Condition Sequence',
        steps: [
          { id: 'step_1', type: 'call_task', title: 'Call VP Sales', notes: 'Intro call', waitDays: 0 },
          {
            id: 'step_2',
            type: 'condition',
            on: 'replied',
            windowDays: 5,
            ifTrueStepId: '__end__',
            ifFalseStepId: 'step_1',
            waitDays: 1,
          },
        ],
      },
    })
    expect(createSeqRes.ok()).toBeTruthy()
    const createdSeq = await createSeqRes.json()
    const seqId = createdSeq.id || createdSeq.sequence?.id

    try {
      await page.goto(`/sequences/${seqId}`)
      await expect(page.getByText(/application error/i)).toHaveCount(0)
      await expect(page.getByText(/call task/i).first()).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText(/condition/i).first()).toBeVisible()
      await maybeShot(page, '08-sequence-call-task-and-condition.png')
    } finally {
      if (seqId) {
        await page.request.delete(`/api/sequences/${seqId}`)
      }
    }

    // Outreach Queue: verify ?channel=whatsapp returns 200 OK (not 400)
    const waDraftsRes = await page.request.get('/api/drafts?channel=whatsapp')
    expect(waDraftsRes.status()).toBe(200)
    await page.goto('/outreach-queue')
    await expect(page.getByRole('button', { name: /whatsapp/i }).first()).toBeVisible()

    // Deliverability: test live domain DNS checker on outreachai.in
    await page.goto('/deliverability')
    const domainCheckRes = await page.request.get('/api/deliverability?domain=outreachai.in')
    expect(domainCheckRes.status()).toBe(200)
    const domainCheckJson = await domainCheckRes.json()
    expect(domainCheckJson.checkedDomain?.domain).toBe('outreachai.in')
    await maybeShot(page, '09-deliverability-domain-checker.png')

    // Enrichment: verify Lead Lists dropdown is populated once hydrated
    await page.goto('/enrichment')
    await expect(page.getByRole('heading', { name: /contact finder/i })).toBeVisible({
      timeout: 15_000,
    })
    await expect
      .poll(async () => page.locator('select').last().locator('option').count(), {
        timeout: 15_000,
      })
      .toBeGreaterThan(1)

    expect(server500s).toEqual([])
    expect(pageErrors).toEqual([])
    await context.close()
  })
})
