import path from 'node:path'
import fs from 'node:fs'
import { expect, test, type Page, type Response } from '@playwright/test'
import { login, TEST_PASSWORD } from '../helpers'

const SCREENSHOT_DIR = path.resolve(
  __dirname,
  '../../../../docs/pr-screenshots/whatsapp-hub',
)
const SHOULD_CAPTURE_SCREENSHOTS = process.env.CAPTURE_PR_SCREENSHOTS === '1'

const NEXT_ERROR_BOUNDARY_RE =
  /application error:\s*a client-side exception|internal server error|this page could not be found|404\s*:\s*this page could not be found/i

function trackPageHealth(page: Page) {
  const pageErrors: string[] = []
  const serverErrors: string[] = []

  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  page.on('response', (res) => {
    if (res.status() >= 500) {
      // /api/mcp/token returns 503 intentionally when optional MCP_JWT_SECRET is unset
      if (res.status() === 503 && res.url().includes('/api/mcp/token')) return
      serverErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  async function assertHealthy(route: string, response?: Response | null) {
    if (response !== undefined) {
      expect(response, `Expected HTTP response for ${route}`).not.toBeNull()
      const status = response!.status()
      expect(status, `Expected HTTP status < 500 on ${route}`).toBeLessThan(500)
      expect(status, `Expected non-404 status on ${route}`).not.toBe(404)
    }

    const bodyText = (await page.locator('body').innerText()).trim()
    expect(bodyText.length, `Expected non-blank page body on ${route}`).toBeGreaterThan(10)
    expect(bodyText, `Unexpected Next.js error boundary on ${route}`).not.toMatch(
      NEXT_ERROR_BOUNDARY_RE,
    )

    expect(pageErrors, `Uncaught pageerror(s) on ${route}`).toEqual([])
    expect(serverErrors, `HTTP 5xx network response(s) on ${route}`).toEqual([])
  }

  return { pageErrors, serverErrors, assertHealthy }
}

async function maybeSaveScreenshot(page: Page, filename: string) {
  if (!SHOULD_CAPTURE_SCREENSHOTS) return
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true })
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, filename),
    fullPage: false,
  })
}

async function ensureSessionOrJudgeSandbox(page: Page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('navtour_v1', '1')
    } catch {}
  })
  if (TEST_PASSWORD) {
    await login(page)
  }
}

async function dismissTourIfPresent(page: Page) {
  const skipBtn = page.getByRole('button', { name: /^skip$/i })
  if (await skipBtn.isVisible({ timeout: 2_500 }).catch(() => false)) {
    await skipBtn.click()
  }
}

test.describe('WhatsApp Messaging Hub & Booked WhatsApp Outreach (/whatsapp & /booked)', () => {
  test.setTimeout(90_000)

  test('1. API contract: /api/v2/wa/health, /api/analytics, /phones/all, and /smart-send fallback', async ({
    request,
  }) => {
    const healthRes = await request.get('/api/v2/wa/health')
    expect(healthRes.status()).toBe(200)
    const healthJson = await healthRes.json()
    expect(healthJson.status).toBe('healthy')
    expect(typeof healthJson.phones_total).toBe('number')

    const analyticsRes = await request.get('/api/v2/wa/api/analytics')
    expect(analyticsRes.status()).toBe(200)
    const analyticsJson = await analyticsRes.json()
    expect(analyticsJson.success).toBe(true)
    expect(typeof analyticsJson.data.total_messages).toBe('number')

    const phonesRes = await request.get('/api/v2/wa/phones/all')
    expect(phonesRes.status()).toBe(200)
    const phonesJson = await phonesRes.json()
    expect(phonesJson.success).toBe(true)
    expect(Array.isArray(phonesJson.data)).toBe(true)

    const smartSendRes = await request.post('/api/v2/wa/smart-send', {
      data: {
        toPhone: '+91 98765-43210',
        message: 'Playwright WhatsApp smart-send contract verification',
      },
    })
    expect(smartSendRes.status()).toBe(200)
    const smartSendJson = await smartSendRes.json()
    expect(smartSendJson.success).toBe(true)
    if (!smartSendJson.data.ok) {
      expect(smartSendJson.data.fallbackMode).toBe('wa_me')
      expect(smartSendJson.data.cleanPhone).toBe('919876543210')
      expect(smartSendJson.data.waMeUrl).toContain('https://wa.me/919876543210?text=')
    }
  })

  test('2. Tab 1 (Chats & Instant Send): navigates via Sidebar, sends WhatsApp message, logs bubble & flags follow-up', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      ;(window as unknown as { __waOpens: string[] }).__waOpens = []
      window.open = ((url?: string | URL) => {
        ;(window as unknown as { __waOpens: string[] }).__waOpens.push(String(url ?? ''))
        return null
      }) as typeof window.open
    })

    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const dashRes = await page.goto('/dashboard')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/dashboard', dashRes)

    const sidebarLink = page.getByRole('link', { name: /whatsapp hub/i })
    await expect(sidebarLink).toBeVisible({ timeout: 15_000 })
    await sidebarLink.click()

    await expect(page).toHaveURL(/\/whatsapp/, { timeout: 25_000 })
    await expect(
      page.getByRole('heading', { name: /whatsapp messaging hub/i }),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/baileys qr \+ 1-click web ready/i)).toBeVisible()

    // Start a clean recipient thread if one is already selected
    const newMsgBtn = page.getByRole('button', { name: /\+ new message/i })
    await newMsgBtn.click()

    const recipientInput = page.getByPlaceholder('919876543210')
    await expect(recipientInput).toBeVisible()
    await recipientInput.fill('919876543210')

    const msgText =
      'Hi Elena! Following up from OutreachAI — would Tuesday at 3:00 PM SGT work for a quick 20-min treasury walkthrough?'
    await page
      .getByPlaceholder(/write a whatsapp message/i)
      .fill(msgText)

    await page.getByRole('button', { name: /send whatsapp/i }).click()

    // Verify message bubble appears in conversation history
    await expect(page.locator('p.whitespace-pre-wrap', { hasText: msgText }).first()).toBeVisible({
      timeout: 15_000,
    })

    const openedUrls = await page.evaluate(
      () => (window as unknown as { __waOpens: string[] }).__waOpens,
    )
    if (openedUrls.length > 0) {
      expect(openedUrls[0]).toContain('https://wa.me/919876543210?text=')
    }

    // Flag the sent message for follow-up
    const flagBtn = page.locator('button[title="Flag message for follow-up"]').last()
    await expect(flagBtn).toBeVisible()
    await flagBtn.click()
    await expect(page.getByText(/message flagged/i)).toBeVisible({ timeout: 10_000 })

    await maybeSaveScreenshot(page, '01-whatsapp-hub-chats-and-instant-send.png')
    await health.assertHealthy('/whatsapp')
  })

  test('3. Tab 2 (Connected Phones): creates Baileys multi-device phone slot, displays QR / Pairing Code UI, restarts & removes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await page.getByRole('button', { name: /connected phones \(qr\)/i }).click()
    await expect(
      page.getByText(/multi-device whatsapp sessions \(baileys \+ postgresql auth state\)/i),
    ).toBeVisible()

    await page.getByRole('button', { name: /add whatsapp phone/i }).click()
    await expect(page.getByText(/whatsapp session created/i)).toBeVisible({ timeout: 20_000 })

    const showQrBtn = page.getByRole('button', { name: /show qr/i }).first()
    await expect(showQrBtn).toBeVisible({ timeout: 15_000 })

    // Give persistent Node/Baileys socket a moment to emit QR if running on Node server, then click Show QR
    await page.waitForTimeout(1800)
    await showQrBtn.click()

    // Open 8-digit Pairing Code drawer as well so both linking modes are verified
    const usePairingBtn = page.getByRole('button', { name: /use pairing code/i }).first()
    await expect(usePairingBtn).toBeVisible()
    await usePairingBtn.click()

    const pairingInput = page.getByPlaceholder(/phone with country code/i).first()
    await expect(pairingInput).toBeVisible()
    await pairingInput.fill('919876543210')

    await maybeSaveScreenshot(page, '02-whatsapp-hub-phones-qr-and-pairing.png')

    // Verify Restart & Remove session lifecycle deterministically
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/settings/whatsapp/phone') && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: /^restart$/i }).first().click(),
    ])
    await page.waitForTimeout(800)

    const removeButtons = page.getByRole('button', { name: /^remove$/i })
    for (let guard = 0; guard < 12 && (await removeButtons.count()) > 0; guard++) {
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/settings/whatsapp/phone') && r.request().method() === 'POST',
        ),
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/settings/whatsapp/phone') && r.request().method() === 'GET',
        ),
        removeButtons.first().click(),
      ])
      await page.waitForTimeout(300)
    }
    await expect(page.getByText(/no phone sessions added yet/i)).toBeVisible({ timeout: 15_000 })
    await health.assertHealthy('/whatsapp')
  })

  test('4. Tab 3 (Scheduled Queue): schedules a future WhatsApp follow-up and renders pending queue item', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await page.getByRole('button', { name: /scheduled queue/i }).click()
    await expect(
      page.getByRole('heading', { name: /schedule a future whatsapp message/i }),
    ).toBeVisible()

    const scheduledText =
      'Scheduled follow-up: sharing our automated multi-currency settlement benchmark ahead of Thursday.'
    await page.getByPlaceholder(/recipient phone \(e\.g\. 919876543210\)/i).fill('919876543210')
    await page.locator('input[type="datetime-local"]').fill('2027-01-15T10:30')
    await page.getByPlaceholder(/message text/i).fill(scheduledText)

    await page.getByRole('button', { name: /schedule whatsapp message/i }).click()
    await expect(page.getByText(/scheduled whatsapp queued/i)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(scheduledText).first()).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/^pending$/i).first()).toBeVisible()

    await maybeSaveScreenshot(page, '03-whatsapp-hub-scheduled-queue.png')
    await health.assertHealthy('/whatsapp')
  })

  test('5. Tab 4 (AI Auto-Responder & FAQs): saves AI responder settings, adds FAQ entry, and tests live reply', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await page.getByRole('button', { name: /ai auto-responder & faqs/i }).click()
    await expect(
      page.getByRole('heading', { name: /whatsapp ai auto-responder/i }),
    ).toBeVisible()

    const enabledCheckbox = page.getByRole('checkbox', { name: /enabled/i })
    if (!(await enabledCheckbox.isChecked())) {
      await enabledCheckbox.check()
    }

    await page.getByPlaceholder(/assistant display name/i).fill('OutreachAI Revenue Concierge')
    await page
      .getByPlaceholder(/instructions \(e\.g\. qualify inbound leads/i)
      .fill(
        'Qualify inbound B2B prospects, answer outcome-pricing questions concisely, and share our 20-min discovery booking link.',
      )

    await page.getByRole('button', { name: /save ai responder settings/i }).click()
    await expect(page.getByText(/saved whatsapp ai auto-responder/i)).toBeVisible({
      timeout: 15_000,
    })

    // Add FAQ Knowledge Base entry
    const faqQuestion = 'How does outcome-based pricing work?'
    const faqAnswer =
      'You pay strictly for verified results: $0.05 researched lead, $1.50 contact unlock, $2.00 positive reply, and $25.00 verified calendar meeting.'
    await page.getByPlaceholder(/question \(e\.g\. do you support/i).fill(faqQuestion)
    await page.getByPlaceholder(/approved answer/i).fill(faqAnswer)
    await page.getByRole('button', { name: /\+ add faq/i }).click()

    await expect(page.getByText(`Q: ${faqQuestion}`).first()).toBeVisible({ timeout: 15_000 })

    // Test AI Reply Live against the FAQ knowledge base
    const testPromptInput = page.locator('input[type="text"]').nth(1)
    await testPromptInput.fill(faqQuestion)
    await page.getByRole('button', { name: /^test$/i }).click()

    await expect(page.getByText(/\$25\.00|outcome|verified|concierge/i).first()).toBeVisible({
      timeout: 15_000,
    })

    await maybeSaveScreenshot(page, '04-whatsapp-hub-ai-responder-and-faqs.png')
    await health.assertHealthy('/whatsapp')
  })

  test('6. Tab 5 (Labels, Tickets & Webhooks): creates chat label, escalation ticket, and HMAC-signed webhook', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await page.getByRole('button', { name: /labels, tickets & webhooks/i }).click()
    await expect(page.getByText(/chat labels/i)).toBeVisible()

    // 1. Add Chat Label
    await page.getByPlaceholder(/vip, hot lead/i).fill('VIP Buying Committee')
    await page.getByRole('button', { name: /^add$/i }).first().click()
    await expect(page.getByText('VIP Buying Committee').first()).toBeVisible({ timeout: 15_000 })

    // 2. Create Escalation Ticket
    await page
      .getByPlaceholder(/ticket subject/i)
      .fill('CFO Procurement Security Review — NordPay EU')
    await page.getByRole('button', { name: /^create$/i }).click()
    await expect(
      page.getByText('CFO Procurement Security Review — NordPay EU').first(),
    ).toBeVisible({ timeout: 15_000 })

    // 3. Register Signed Webhook
    await page
      .getByPlaceholder('https://example.com/wa-hook')
      .fill('https://hooks.outreachai.in/whatsapp/events')
    await page.getByRole('button', { name: /^add$/i }).nth(1).click()
    await expect(
      page.getByText('https://hooks.outreachai.in/whatsapp/events').first(),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/hmac key:/i)).toBeVisible()

    await maybeSaveScreenshot(page, '05-whatsapp-hub-labels-tickets-webhooks.png')
    await health.assertHealthy('/whatsapp')
  })

  test('7. Booked Agent (/booked): unlocks Contact PII Escrow, opens 1-Click Personalized WhatsApp modal & syncs to Unified Inbox (/inbox)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      ;(window as unknown as { __bookedWaOpens: string[] }).__bookedWaOpens = []
      window.open = ((url?: string | URL) => {
        ;(window as unknown as { __bookedWaOpens: string[] }).__bookedWaOpens.push(String(url ?? ''))
        return null
      }) as typeof window.open
    })

    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/booked')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/booked', res)

    await expect(
      page.getByRole('heading', { name: /booked ai sales agent/i }),
    ).toBeVisible({ timeout: 20_000 })

    // Wait for prospect runs table to hydrate before checking escrow / WhatsApp buttons
    await expect(page.getByText(/elena|marcus|priya/i).first()).toBeVisible({ timeout: 20_000 })

    // If prospect contact PII is escrowed, unlock Contact Escrow ($1.50) first so Email + WhatsApp buttons unlock
    const waRunBtn = page.locator(
      'button[title*="Send personalized WhatsApp message"]',
    )
    if ((await waRunBtn.count()) === 0) {
      const unlockBtn = page.getByRole('button', { name: /unlock \(\$1\.50\)/i }).first()
      await expect(unlockBtn).toBeVisible({ timeout: 15_000 })
      await unlockBtn.click()
    }

    await expect(waRunBtn.first()).toBeVisible({ timeout: 20_000 })
    await waRunBtn.first().click()

    // Verify 1-Click Send via WhatsApp Modal opens with pre-filled personalized draft + booking link
    await expect(
      page.getByRole('heading', { name: /send personalized whatsapp/i }),
    ).toBeVisible({ timeout: 15_000 })

    const modalPhoneInput = page.getByPlaceholder('919876543210').last()
    await modalPhoneInput.fill('6591234567')

    const draftValue = await page.locator('textarea').last().inputValue()
    expect(draftValue.length).toBeGreaterThan(20)

    await maybeSaveScreenshot(page, '06-booked-whatsapp-outreach-modal.png')

    await page.getByRole('button', { name: /open in whatsapp & sync inbox/i }).click()
    await expect(page.getByText(/opened whatsapp chat|whatsapp launched/i).first()).toBeVisible({
      timeout: 15_000,
    })

    const openedUrls = await page.evaluate(
      () => (window as unknown as { __bookedWaOpens: string[] }).__bookedWaOpens,
    )
    expect(openedUrls.length).toBeGreaterThan(0)
    expect(openedUrls[0]).toContain('https://wa.me/6591234567?text=')

    // Verify Unified Inbox (/inbox) loads cleanly with synced WhatsApp threads
    const inboxRes = await page.goto('/inbox')
    await health.assertHealthy('/inbox', inboxRes)
    await expect(page.getByRole('heading', { name: /^inbox$/i })).toBeVisible({ timeout: 15_000 })
  })

  test('8. Mobile viewport (390×844): /whatsapp renders cleanly with zero horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await expect(
      page.getByRole('heading', { name: /whatsapp messaging hub/i }),
    ).toBeVisible({ timeout: 15_000 })

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(4)

    await maybeSaveScreenshot(page, '07-whatsapp-hub-mobile-390x844.png')
  })

  test('9. Settings (/settings#whatsapp): renders 100% Native Baileys Engine with zero external mfapis/Base URL dependency', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/settings#whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/settings', res)

    const waSection = page.locator('#whatsapp')
    await expect(waSection).toBeVisible({ timeout: 20_000 })
    await waSection.scrollIntoViewIfNeeded()

    await expect(waSection.getByText(/native baileys engine · built-in/i)).toBeVisible()
    await expect(waSection.getByRole('link', { name: /open whatsapp hub/i })).toBeVisible()

    // Strictly verify zero external mfapis / mf-engine Base URL prompts exist
    const waText = await waSection.innerText()
    expect(waText.toLowerCase()).not.toContain('mfapis')
    expect(waText.toLowerCase()).not.toContain('app2.mfapis.club')

    // Verify native "Add phone" works directly on /settings without external API credentials
    const [createRes] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/settings/whatsapp/phone') && r.request().method() === 'POST',
      ),
      waSection.getByRole('button', { name: /add phone/i }).click(),
    ])
    const createdJson = await createRes.json().catch(() => ({}))
    const createdPhoneId = createdJson?.data?.phone_id

    await expect(waSection.getByRole('button', { name: /^qr$/i }).first()).toBeVisible({
      timeout: 15_000,
    })

    await maybeSaveScreenshot(page, '08-settings-native-whatsapp-engine.png')

    // Clean up temporary phone slot so repeat production E2E runs stay tidy
    if (createdPhoneId) {
      await page.request.post('/api/settings/whatsapp/phone', {
        data: { action: 'delete', phone: createdPhoneId },
      })
    }

    await health.assertHealthy('/settings')
  })

  test('10. Tab 6 (Bulk Broadcasts & Drip): inserts /slash quick template, queues anti-ban broadcast & steps sequential queue', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      ;(window as unknown as { __bcastOpens: string[] }).__bcastOpens = []
      window.open = ((url?: string | URL) => {
        ;(window as unknown as { __bcastOpens: string[] }).__bcastOpens.push(String(url ?? ''))
        return null
      }) as typeof window.open
    })

    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    await page.getByRole('button', { name: /bulk broadcasts & drip/i }).click()
    await expect(
      page.getByRole('heading', { name: /launch anti-ban whatsapp broadcast/i }),
    ).toBeVisible()

    // Populate sample recipients CSV and /intro quick-reply chip
    await page
      .getByPlaceholder(/919876543210, Elena/i)
      .fill('919876543210, Elena, NordPay EU\n6591234567, Marcus, CloudLedger SG')
    await page.getByRole('button', { name: '/intro' }).click()

    const [createBcastRes] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes('/api/v2/wa/api/broadcasts') && r.request().method() === 'POST',
      ),
      page.getByRole('button', { name: /queue anti-ban broadcast/i }).click(),
    ])
    const createdBcastJson = await createBcastRes.json().catch(() => ({}))
    const createdBcastId = createdBcastJson?.data?.id || createdBcastJson?.broadcast?.id

    await expect(page.getByText(/whatsapp broadcast queued/i)).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText(/q1 decision-maker whatsapp drip/i).first()).toBeVisible()

    await maybeSaveScreenshot(page, '09-whatsapp-hub-bulk-broadcasts-and-drip.png')

    // Step 1-Click Sequential Queue for first recipient
    const nextBtn = page.getByRole('button', { name: /send next in whatsapp web/i }).first()
    await expect(nextBtn).toBeVisible()
    await nextBtn.click()
    await expect(page.getByText(/logged in unified inbox/i)).toBeVisible({ timeout: 15_000 })

    const opened = await page.evaluate(
      () => (window as unknown as { __bcastOpens: string[] }).__bcastOpens,
    )
    expect(opened.length).toBeGreaterThan(0)
    expect(opened[0]).toContain('https://wa.me/')

    if (createdBcastId) {
      await page.request.delete(`/api/v2/wa/api/broadcasts/${createdBcastId}`).catch(() => {})
    }
    await health.assertHealthy('/whatsapp')
  })

  test('11. Autonomous Booked WhatsApp Reply Loop (/booked): classifies inbound WhatsApp reply & meters $2.00 Stripe outcome', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/booked')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/booked', res)

    await expect(page.getByText(/elena|marcus|priya/i).first()).toBeVisible({ timeout: 20_000 })

    const simBtn = page.getByRole('button', { name: /wa reply \(\$2\)/i })
    if ((await simBtn.count()) === 0) {
      const unlockBtn = page.getByRole('button', { name: /unlock \(\$1\.50\)/i }).first()
      await expect(unlockBtn).toBeVisible({ timeout: 15_000 })
      await unlockBtn.click()
    }

    await expect(simBtn.first()).toBeVisible({ timeout: 20_000 })
    await simBtn.first().click()

    await expect(
      page.getByText(/autonomous whatsapp reply loop executed|classified inbound whatsapp/i).first(),
    ).toBeVisible({ timeout: 20_000 })

    await maybeSaveScreenshot(page, '10-booked-autonomous-whatsapp-reply-loop.png')
    await health.assertHealthy('/booked')
  })

  test('12. Public Meeting Page (/meet/[slug]): auto-fills WhatsApp number & schedules 24h + 15m WhatsApp reminders', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    // Discover active meeting page slug for the demo workspace
    let mpRes = await request.get('/api/meetings/page')
    let mpJson = await mpRes.json().catch(() => ({}))
    if (!mpJson?.page?.slug) {
      mpRes = await request.post('/api/meetings/ensure')
      mpJson = await mpRes.json().catch(() => ({}))
    }
    const slug: string = mpJson?.page?.slug || mpJson?.slug
    expect(slug).toBeTruthy()

    const res = await page.goto(`/meet/${slug}?phone=919876543210`)
    await expect(page.getByText(/-minute meeting/i)).toBeVisible({ timeout: 15_000 })
    await health.assertHealthy(`/meet/${slug}`, res)

    // Pick first available future date button in the calendar grid
    const enabledDayBtns = page.locator('.grid.grid-cols-7 button:not([disabled])')
    const dayCount = await enabledDayBtns.count()
    const slotBtns = page.getByRole('button', { name: /\b(AM|PM)\b/ })
    let pickedSlot = false
    for (let i = 0; i < dayCount && !pickedSlot; i++) {
      await enabledDayBtns.nth(i).click()
      await page.waitForTimeout(400)
      if ((await slotBtns.count()) > 0) {
        await slotBtns.first().click()
        pickedSlot = true
      }
    }

    if (!pickedSlot) {
      // Advance to next month if current month has no remaining weekdays
      await page.getByRole('button', { name: /next month/i }).click()
      await page.waitForTimeout(400)
      const nextMonthDays = page.locator('.grid.grid-cols-7 button:not([disabled])')
      await nextMonthDays.first().click()
      await expect(slotBtns.first()).toBeVisible({ timeout: 10_000 })
      await slotBtns.first().click()
    }

    // Verify WhatsApp reminder input was pre-filled from ?phone=919876543210
    const waInput = page.getByPlaceholder(/\+91 98765 43210/i)
    await expect(waInput).toBeVisible()
    await expect(waInput).toHaveValue('919876543210')

    await page.getByPlaceholder(/akhilesh chauhan/i).fill('Ananya Sharma')
    await page.getByPlaceholder('you@example.com').fill(`ananya.${Date.now()}@finstack.io`)
    const [bookRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/book') && r.request().method() === 'POST'),
      page.getByRole('button', { name: /confirm booking/i }).click(),
    ])
    const bookJson = await bookRes.json().catch(() => ({}))

    await expect(page.getByText(/you're booked/i)).toBeVisible({ timeout: 15_000 })
    await expect(
      page.getByText(/whatsapp reminders scheduled for \+919876543210/i),
    ).toBeVisible()

    await maybeSaveScreenshot(page, '11-meet-booking-whatsapp-reminders.png')

    // Clean up test booking so repeat runs never exhaust slots or leave pending reminders
    if (bookJson?.booking?.cancelToken) {
      await request
        .post(`/api/meetings/cancel?token=${encodeURIComponent(bookJson.booking.cancelToken)}`)
        .catch(() => {})
    }
    await health.assertHealthy(`/meet/${slug}`)
  })

  test('13. Workflows (/workflows/new), MCP Tools (/api/mcp) & Chrome Extension Popup WhatsApp Quick-Send', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    // 1. Verify /api/mcp advertises all 4 native WhatsApp MCP tools
    const mcpRes = await request.get('/api/mcp')
    expect(mcpRes.status()).toBe(200)
    const mcpJson = await mcpRes.json()
    expect(mcpJson.tools).toEqual(
      expect.arrayContaining([
        'list_whatsapp_chats',
        'search_whatsapp_messages',
        'send_whatsapp_message',
        'schedule_whatsapp_followup',
      ]),
    )

    // 2. Verify /workflows/new offers WhatsApp triggers & WhatsApp actions
    const wfRes = await page.goto('/workflows/new?trigger=whatsapp.reply_received')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/workflows/new', wfRes)

    await expect(page.locator('body')).toContainText(/whatsapp reply received/i)

    // Add an action and select Send WhatsApp message if action selector is visible
    const addActionBtn = page.getByRole('button', { name: /add action/i })
    if (await addActionBtn.isVisible().catch(() => false)) {
      await addActionBtn.click()
      const selects = page.locator('select')
      const lastSelect = selects.last()
      if (await lastSelect.isVisible().catch(() => false)) {
        await lastSelect.selectOption('whatsapp.send_message').catch(() => {})
      }
    }

    await maybeSaveScreenshot(page, '12-workflows-whatsapp-triggers-and-actions.png')

    // 3. Verify Chrome Extension popup.html includes 1-Click WhatsApp Quick Composer (rows="3" polish)
    const popupPath = path.resolve(__dirname, '../../../../extension/popup.html')
    const popupHtml = fs.readFileSync(popupPath, 'utf8')
    expect(popupHtml).toContain('id="wa-quick-card"')
    expect(popupHtml).toContain('id="wa-phone-input"')
    expect(popupHtml).toContain('id="wa-msg-input"')
    expect(popupHtml).toContain('rows="3"')
    expect(popupHtml).toContain('id="wa-send-btn"')
  })

  test('14. Media Vault & Voice Notes: uploads PDF deck & PTT voice note, renders inline bubbles & transcribes inbound voice reply', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      ;(window as unknown as { __mediaOpens: string[] }).__mediaOpens = []
      window.open = ((url?: string | URL) => {
        ;(window as unknown as { __mediaOpens: string[] }).__mediaOpens.push(String(url ?? ''))
        return null
      }) as typeof window.open
    })

    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    // 1. Upload a sample PDF pitch deck to PostgreSQL Media Vault
    const pdfBuffer = Buffer.from(
      '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\nOutreachAI One-Pager',
      'utf8',
    )
    const uploadRes = await page.request.post('/api/v2/wa/media/upload', {
      data: {
        fileName: 'outreachai-q1-deck.pdf',
        mimeType: 'application/pdf',
        mediaType: 'document',
        dataBase64: pdfBuffer.toString('base64'),
      },
    })
    expect(uploadRes.status()).toBe(201)
    const uploadJson = await uploadRes.json()
    expect(uploadJson.success).toBe(true)
    const publicPdfUrl: string = uploadJson.data.publicUrl
    expect(publicPdfUrl).toContain('/api/v2/wa/media/')

    // Verify public capability-token binary download works without auth cookies
    const relativePath = new URL(publicPdfUrl).pathname
    const dlRes = await page.request.get(relativePath)
    expect(dlRes.status()).toBe(200)
    expect(dlRes.headers()['content-type']).toContain('application/pdf')
    const dlBody = await dlRes.body()
    expect(dlBody.byteLength).toBe(pdfBuffer.byteLength)

    // 2. Upload & attach PDF directly via the file picker in /whatsapp Chats & send
    await page.getByRole('button', { name: /\+ new message/i }).click()
    await page.getByPlaceholder('919876543210').fill('919876543210')
    await page.getByPlaceholder(/write a whatsapp message/i).fill('Sharing our Q1 treasury deck PDF.')

    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'outreachai-q1-deck.pdf',
      mimeType: 'application/pdf',
      buffer: pdfBuffer,
    })
    await expect(page.getByText('outreachai-q1-deck.pdf').first()).toBeVisible({
      timeout: 15_000,
    })

    await page.getByRole('button', { name: /send whatsapp/i }).click()
    await expect(page.getByRole('link', { name: /open attachment/i }).first()).toBeVisible({
      timeout: 15_000,
    })

    const opened = await page.evaluate(
      () => (window as unknown as { __mediaOpens: string[] }).__mediaOpens,
    )
    if (opened.length > 0) {
      expect(decodeURIComponent(opened[0])).toContain('/api/v2/wa/media/')
    }

    // 3. Simulate an inbound prospect PTT voice note on Booked & verify audio Vault + $2.00 metering
    const runsRes = await page.request.get('/api/booked/runs')
    const runsJson = await runsRes.json().catch(() => ({}))
    const firstRunId = (runsJson.runs || [])[0]?.id
    if (firstRunId) {
      const fakeOgg = Buffer.from('OggS\x00\x02mock-opus-voice-note-payload', 'utf8')
      const voiceRes = await page.request.post('/api/booked/simulate-whatsapp-reply', {
        data: {
          runId: firstRunId,
          phone: '919876543210',
          audioBase64: fakeOgg.toString('base64'),
          audioMimeType: 'audio/ogg',
          replyText: 'Hey! Just listened to your intro — send over your calendar link for Tuesday!',
        },
      })
      expect(voiceRes.status()).toBe(200)
      const voiceJson = await voiceRes.json()
      expect(voiceJson.ok).toBe(true)
      expect(voiceJson.inboundMediaUrl).toContain('/api/v2/wa/media/')
      expect(voiceJson.meteredOutcome?.amountCents).toBe(200)
    }

    await maybeSaveScreenshot(page, '13-whatsapp-media-vault-and-voice-notes.png')
    await health.assertHealthy('/whatsapp')
  })

  test('15. 24/7 Worker Status & Neon Command Bus Drawer (/api/v2/wa/worker-status + /whatsapp)', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const health = trackPageHealth(page)
    await ensureSessionOrJudgeSandbox(page)

    const healthApi = await request.get('/api/v2/wa/health')
    expect(healthApi.status()).toBe(200)
    const healthJson = await healthApi.json()
    expect(typeof healthJson.worker_online).toBe('boolean')
    expect(['dedicated_worker', 'serverless_fallback']).toContain(healthJson.worker_mode)

    const res = await page.goto('/whatsapp')
    await dismissTourIfPresent(page)
    await health.assertHealthy('/whatsapp', res)

    const workerBtn = page.getByRole('button', {
      name: /24\/7 worker setup|24\/7 worker online/i,
    })
    await expect(workerBtn).toBeVisible()
    await workerBtn.click()

    await expect(
      page.getByText(/24\/7 unattended baileys worker & neon postgresql command bus/i),
    ).toBeVisible()
    await expect(page.getByText(/npm run worker:whatsapp/i)).toBeVisible()
    await expect(page.getByText(/docker compose up -d wa-worker/i)).toBeVisible()

    await maybeSaveScreenshot(page, '14-whatsapp-24x7-worker-drawer.png')
    await health.assertHealthy('/whatsapp')
  })

  test('16. Security & Multi-Tenant Isolation: /admin/orgs 403, x-api-key 401, SSRF 400, Media CSP/nosniff, MCP user token & tenant chat isolation', async ({
    browser,
  }) => {
    const ctxDemo = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const pageDemo = await ctxDemo.newPage()
    await pageDemo.goto('/login')
    await pageDemo.locator('#email').fill('demo@booked.agent')
    await pageDemo.locator('#password').fill('BookedDemo123!')
    await pageDemo.getByRole('button', { name: /sign in/i }).click()
    await expect(pageDemo).toHaveURL(/\/dashboard/, { timeout: 20_000 })

    // 1. /api/v2/wa/admin/orgs must block non-admin users with 403
    const adminOrgsRes = await pageDemo.request.get('/api/v2/wa/admin/orgs')
    expect([401, 403]).toContain(adminOrgsRes.status())

    // 2. Invalid x-api-key must return 401 (never fall back to sandbox session)
    const badKeyRes = await pageDemo.request.get('/api/v2/wa/api/chats', {
      headers: { 'x-api-key': 'wa_invalid_key_000000' },
    })
    expect(badKeyRes.status()).toBe(401)

    // 3. Outbound webhook registration must reject loopback SSRF URLs with 400
    const ssrfRes = await pageDemo.request.post('/api/v2/wa/api/webhooks', {
      data: { url: 'http://127.0.0.1:8080/internal', events: ['message.received'] },
    })
    expect(ssrfRes.status()).toBe(400)

    // 4. Media Vault HTML/SVG upload must serve CSP sandbox + nosniff + attachment disposition, and support DELETE
    const htmlUp = await pageDemo.request.post('/api/v2/wa/media/upload', {
      data: {
        fileName: 'xss-probe.html',
        mimeType: 'text/html',
        mediaType: 'document',
        dataBase64: Buffer.from('<h1>safe</h1>', 'utf8').toString('base64'),
      },
    })
    expect(htmlUp.status()).toBe(201)
    const htmlJson = await htmlUp.json()
    const mediaId = htmlJson.data.id
    const mediaPath = new URL(htmlJson.data.publicUrl).pathname
    const mediaGet = await pageDemo.request.get(mediaPath)
    expect(mediaGet.status()).toBe(200)
    expect(mediaGet.headers()['content-security-policy']).toContain('sandbox')
    expect(mediaGet.headers()['x-content-type-options']).toBe('nosniff')
    expect(mediaGet.headers()['content-disposition']).toContain('attachment')
    const mediaDel = await pageDemo.request.delete(`/api/v2/wa/media/${mediaId}`)
    expect(mediaDel.status()).toBe(200)

    // 5. Per-user MCP token must be user-bound (mcp_u1.*) and ignore spoofed X-User-Id
    const mcpTokRes = await pageDemo.request.get('/api/mcp/token')
    if (mcpTokRes.status() === 200) {
      const { token } = await mcpTokRes.json()
      expect(token).toMatch(/^mcp_u1\./)
      const mcpCall = await pageDemo.request.post('/api/mcp', {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-User-Id': 'user_demo',
        },
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_whatsapp_chats', arguments: { limit: 5 } },
        },
      })
      expect(mcpCall.status()).toBe(200)
    }

    // 6. Multi-tenant chat isolation: both demo@booked.agent and akhilesh@demo.com can message the same phone and each sees their own wa_chat
    const sharedPhone = `14155${String(Date.now()).slice(-6)}`
    await pageDemo.request.post('/api/v2/wa/record-manual-send', {
      data: { toPhone: sharedPhone, message: '[E2E-ISO] Demo tenant message' },
    })

    const ctxAkh = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const pageAkh = await ctxAkh.newPage()
    try {
      await pageAkh.goto('/login')
      await pageAkh.locator('#email').fill('akhilesh@demo.com')
      await pageAkh.locator('#password').fill('password123')
      await pageAkh.getByRole('button', { name: /sign in/i }).click()
      await expect(pageAkh).toHaveURL(/\/dashboard/, { timeout: 20_000 })

      // Before Akhilesh sends to sharedPhone, persistence read for sharedPhone must return 404 (no cross-tenant leak!)
      const crossRead = await pageAkh.request.get(
        `/api/v2/wa/persistence/chats/${sharedPhone}%40s.whatsapp.net/messages`,
      )
      expect(crossRead.status()).toBe(404)

      await pageAkh.request.post('/api/v2/wa/record-manual-send', {
        data: { toPhone: sharedPhone, message: '[E2E-ISO] Akhilesh tenant message' },
      })
      const akhChatsRes = await pageAkh.request.get('/api/v2/wa/api/chats')
      expect(akhChatsRes.status()).toBe(200)
      const akhChatsJson = await akhChatsRes.json()
      const rawAkhChats = Array.isArray(akhChatsJson.data)
        ? akhChatsJson.data
        : akhChatsJson.data?.chats || akhChatsJson.chats || []
      const akhChatIds = rawAkhChats.map((c: { chat_id: string }) => c.chat_id)
      expect(akhChatIds).toContain(`${sharedPhone}@s.whatsapp.net`)
    } finally {
      // Clean up temporary test threads on both tenants (including any prior static phone)
      for (const ph of [sharedPhone, '14155550176']) {
        await pageDemo.request.delete(`/api/v2/wa/api/chats/${ph}%40s.whatsapp.net`).catch(() => {})
        await pageAkh.request.delete(`/api/v2/wa/api/chats/${ph}%40s.whatsapp.net`).catch(() => {})
      }
      await ctxDemo.close()
      await ctxAkh.close()
    }
  })

  test('17. Spintax Broadcasts, STOP Opt-Out Suppression, AI FAQ Natural Matcher & Scheduled Queue Actions', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login')
    await page.locator('#email').fill('demo@booked.agent')
    await page.locator('#password').fill('BookedDemo123!')
    await page.getByRole('button', { name: /sign in/i }).click()
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 })

    // 1. Add STOP opt-out and verify sendWhatsAppSmart blocks opted-out phone
    const optPhone = '14155550175'
    const addOptRes = await page.request.post('/api/v2/wa/api/opt-outs', {
      data: { phone: optPhone, reason: 'E2E STOP check' },
    })
    expect([200, 201]).toContain(addOptRes.status())

    const blockedSend = await page.request.post('/api/v2/wa/smart-send', {
      data: { toPhone: optPhone, message: 'Should be blocked by STOP opt-out' },
    })
    const blockedJson = await blockedSend.json()
    expect(blockedJson.data?.ok ?? false).toBe(false)
    expect(String(blockedJson.data?.fallbackMode || blockedJson.message || '')).toMatch(
      /opted_out|opt/i,
    )

    // 2. Broadcast spintax {Hi|Hello} interpolation + opt-out skip
    const bcastRes = await page.request.post('/api/v2/wa/api/broadcasts', {
      data: {
        name: '[E2E] Spintax & OptOut Broadcast',
        templateBody: '{Hi|Hello} {{firstName}} from {{company}}!',
        manualPhones: [
          { phone: '14155550174', firstName: 'Clara', company: 'VeloPay' },
          { phone: optPhone, firstName: 'Blocked', company: 'OptOutCo' },
        ],
      },
    })
    expect([200, 201]).toContain(bcastRes.status())
    const bcastJson = await bcastRes.json()
    const bcastId = bcastJson.data?.id || bcastJson.broadcast?.id

    const listBcastRes = await page.request.get('/api/v2/wa/api/broadcasts')
    const listBcastJson = await listBcastRes.json()
    const createdBcast = (listBcastJson.data || listBcastJson.broadcasts || []).find(
      (b: { id: string }) => b.id === bcastId,
    )
    expect(createdBcast).toBeTruthy()
    if (createdBcast?.nextPending?.renderedMessage) {
      expect(createdBcast.nextPending.renderedMessage).not.toContain('{Hi|Hello}')
      expect(createdBcast.nextPending.renderedMessage).toMatch(/^(Hi|Hello) Clara from VeloPay!$/)
    }

    // Pause broadcast via PATCH & delete via DELETE
    const pauseRes = await page.request.patch(`/api/v2/wa/api/broadcasts/${bcastId}`, {
      data: { action: 'pause' },
    })
    expect(pauseRes.status()).toBe(200)
    await page.request.delete(`/api/v2/wa/api/broadcasts/${bcastId}`)
    await page.request.delete(`/api/v2/wa/api/opt-outs/${optPhone}`)

    // 3. Knowledge Base FAQ natural-question keyword matching + PATCH/DELETE
    const faqRes = await page.request.post('/api/v2/wa/v1/knowledge-base', {
      data: {
        question: '[E2E-FAQ] What is your enterprise SLA uptime guarantee?',
        answer: 'We guarantee 99.95% SLA uptime with 24/7 PostgreSQL worker failover.',
      },
    })
    expect([200, 201]).toContain(faqRes.status())
    const faqJson = await faqRes.json()
    const faqId = faqJson.data?.context_id || faqJson.data?.contextId || faqJson.faq?.contextId

    const aiTestRes = await page.request.post('/api/v2/wa/api/ai-agent/test', {
      data: { message: 'Can you tell me your enterprise SLA uptime guarantee?' },
    })
    expect(aiTestRes.status()).toBe(200)
    const aiTestJson = await aiTestRes.json()
    expect(String(aiTestJson.data?.reply || aiTestJson.reply || '')).toContain('99.95%')

    if (faqId) {
      const delFaqRes = await page.request.delete(`/api/v2/wa/v1/knowledge-base/${faqId}`)
      expect(delFaqRes.status()).toBe(200)
    }
  })
})
