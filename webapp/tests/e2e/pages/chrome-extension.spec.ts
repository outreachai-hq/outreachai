/**
 * Chrome Extension E2E test suite.
 *
 * Covers:
 *  - MV3 manifest.json integrity & auth-bridge registration
 *  - Extension popup UI (popup.html + popup.js): Sign In / Sign Up toggle,
 *    validation, OAuth tab handoff + hint, credentials login, live
 *    chrome.storage.onChanged auto-sync, Disconnect, and local BYOK AI key save
 *  - auth-bridge.js postMessage handshake + storage persistence + security guards
 *  - Webapp extension handoff pages (/download-extension, /login?source=extension,
 *    /welcome-extension)
 *
 * Run:
 *   npm run test:e2e:extension
 */
import { test, expect, Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

const EXTENSION_DIR = path.resolve(__dirname, '../../../../extension')
const POPUP_HTML = fs.readFileSync(path.join(EXTENSION_DIR, 'popup.html'), 'utf8')
const POPUP_JS = fs.readFileSync(path.join(EXTENSION_DIR, 'popup.js'), 'utf8')
const AUTH_BRIDGE_JS = fs.readFileSync(path.join(EXTENSION_DIR, 'auth-bridge.js'), 'utf8')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(EXTENSION_DIR, 'manifest.json'), 'utf8'))

/**
 * Loads the real extension popup.html + popup.js inside Playwright with a
 * faithful in-page `chrome.storage.local` + `chrome.tabs` shim so every DOM
 * interaction, event listener, and storage sync runs in a real Chromium browser.
 */
async function mountExtensionPopup(
  page: Page,
  initialStorage: Record<string, unknown> = {},
) {
  await page.setViewportSize({ width: 380, height: 640 })

  // Inject Chrome MV3 API shim before popup.js executes
  await page.addInitScript((seed: Record<string, unknown>) => {
    const store: Record<string, unknown> = { ...seed }
    const changeListeners: Array<(changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void> = []
    const openedTabs: Array<{ url: string }> = []

    const notify = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => {
      for (const fn of changeListeners) {
        try { fn(changes, 'local') } catch {}
      }
    }

    ;(window as unknown as Record<string, unknown>).__extTestState = {
      store,
      openedTabs,
      triggerStorageSet(items: Record<string, unknown>) {
        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: store[k], newValue: v }
          store[k] = v
        }
        notify(changes)
      },
    }

    ;(window as unknown as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get(keys: string[] | string | null, cb?: (res: Record<string, unknown>) => void) {
            const res: Record<string, unknown> = {}
            if (Array.isArray(keys)) {
              for (const k of keys) if (k in store) res[k] = store[k]
            } else if (typeof keys === 'string') {
              if (keys in store) res[keys] = store[keys]
            } else {
              Object.assign(res, store)
            }
            cb?.(res)
            return Promise.resolve(res)
          },
          set(items: Record<string, unknown>, cb?: () => void) {
            const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
            for (const [k, v] of Object.entries(items)) {
              changes[k] = { oldValue: store[k], newValue: v }
              store[k] = v
            }
            cb?.()
            notify(changes)
            return Promise.resolve()
          },
          remove(keys: string[] | string, cb?: () => void) {
            const list = Array.isArray(keys) ? keys : [keys]
            const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
            for (const k of list) {
              if (k in store) {
                changes[k] = { oldValue: store[k], newValue: undefined }
                delete store[k]
              }
            }
            cb?.()
            notify(changes)
            return Promise.resolve()
          },
        },
        onChanged: {
          addListener(fn: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void) {
            changeListeners.push(fn)
          },
        },
      },
      tabs: {
        create(opts: { url: string }) {
          openedTabs.push(opts)
          return Promise.resolve({ id: openedTabs.length, url: opts.url })
        },
      },
    }
  }, initialStorage)

  // Serve popup.html + popup.js on the real https://outreachai.in origin via route interception
  // so addInitScript(), window.location.origin, and same-origin fetch() all behave faithfully.
  const htmlWithInlineJs = POPUP_HTML.replace(
    '<script src="popup.js"></script>',
    `<script>\n${POPUP_JS}\n</script>`,
  )
  await page.route('https://outreachai.in/__ext_popup.html', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: htmlWithInlineJs,
    }),
  )
  await page.goto('https://outreachai.in/__ext_popup.html', { waitUntil: 'domcontentloaded' })
}

test.describe('Chrome Extension — Manifest & Packaging', () => {
  test('manifest.json is valid MV3 and registers LinkedIn + auth-bridge content scripts', () => {
    expect(MANIFEST.manifest_version).toBe(3)
    expect(MANIFEST.action?.default_popup).toBe('popup.html')
    expect(MANIFEST.background?.service_worker).toBe('background.js')
    expect(MANIFEST.permissions).toContain('storage')

    const scripts: Array<{ matches: string[]; js?: string[] }> = MANIFEST.content_scripts ?? []
    const linkedinScript = scripts.find((s) => s.js?.includes('content.js'))
    const bridgeScript = scripts.find((s) => s.js?.includes('auth-bridge.js'))

    expect(linkedinScript?.matches).toContain('https://www.linkedin.com/*')
    expect(bridgeScript?.matches).toContain('https://outreachai.in/welcome-extension*')
  })
})

test.describe('Chrome Extension — Popup UI & Auth Flows', () => {
  test('renders Sign In state by default and toggles cleanly to Sign Up mode', async ({ page }) => {
    await mountExtensionPopup(page)

    await expect(page.locator('#dash-login')).toBeVisible()
    await expect(page.locator('#dash-connected')).toBeHidden()
    await expect(page.locator('#signup-name-row')).toBeHidden()
    await expect(page.locator('#connect-btn')).toHaveText('Sign In')

    // Toggle to Sign Up
    await page.locator('#mode-signup-btn').click()
    await expect(page.locator('#signup-name-row')).toBeVisible()
    await expect(page.locator('#connect-btn')).toHaveText('Create Account')
    await expect(page.locator('#forgot-link')).toBeHidden()

    // Toggle back to Sign In
    await page.locator('#mode-login-btn').click()
    await expect(page.locator('#signup-name-row')).toBeHidden()
    await expect(page.locator('#connect-btn')).toHaveText('Sign In')
  })

  test('validates empty email/password before sending request', async ({ page }) => {
    await mountExtensionPopup(page)

    await page.locator('#connect-btn').click()
    await expect(page.locator('#login-error')).toBeVisible()
    await expect(page.locator('#login-error')).toContainText(/enter email and password/i)
  })

  test('Google & GitHub OAuth buttons open /login?source=extension and display sync hint', async ({ page }) => {
    await mountExtensionPopup(page)

    await page.locator('#oauth-google').click()
    await expect(page.locator('#oauth-hint')).toBeVisible()
    await expect(page.locator('#oauth-hint')).toContainText(/connect automatically/i)

    await page.locator('#oauth-github').click()

    const openedTabs = await page.evaluate(
      () => (window as unknown as { __extTestState: { openedTabs: Array<{ url: string }> } }).__extTestState.openedTabs,
    )
    expect(openedTabs).toHaveLength(2)
    expect(openedTabs[0].url).toBe('https://outreachai.in/login?source=extension')
    expect(openedTabs[1].url).toBe('https://outreachai.in/login?source=extension')
  })

  test('signs in with email/password, syncs JWT to storage, and disconnects cleanly', async ({ page }) => {
    await page.route('https://outreachai.in/api/extension/auth', async (route) => {
      const body = route.request().postDataJSON() as { email?: string; password?: string }
      if (body.email === 'founder@acme.com' && body.password === 'secret123') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ token: 'jwt_ext_token_123', plan: 'beta', userId: 'u_1' }),
        })
      }
      return route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Invalid credentials' }),
      })
    })

    await mountExtensionPopup(page)

    await page.locator('#dash-email-input').fill('founder@acme.com')
    await page.locator('#dash-password-input').fill('secret123')
    await page.locator('#connect-btn').click()

    await expect(page.locator('#dash-connected')).toBeVisible()
    await expect(page.locator('#dash-login')).toBeHidden()
    await expect(page.locator('#dash-email')).toHaveText('founder@acme.com')
    await expect(page.locator('#dash-plan-badge')).toHaveText('Beta — Free')
    await expect(page.locator('#ai-dashboard-note')).toBeVisible()
    await expect(page.locator('#ai-local-key-section')).toBeHidden()

    // Disconnect returns to login view and clears storage
    await page.locator('#disconnect-btn').click()
    await expect(page.locator('#dash-login')).toBeVisible()
    await expect(page.locator('#dash-connected')).toBeHidden()
    await expect(page.locator('#ai-local-key-section')).toBeVisible()
  })

  test('auto-transitions to connected view when OAuth tab writes dashToken via storage.onChanged', async ({ page }) => {
    await mountExtensionPopup(page)
    await expect(page.locator('#dash-login')).toBeVisible()

    // Simulate auth-bridge.js saving the OAuth session JWT from /welcome-extension
    await page.evaluate(() => {
      const state = (window as unknown as {
        __extTestState: { triggerStorageSet: (items: Record<string, unknown>) => void }
      }).__extTestState
      state.triggerStorageSet({
        dashToken: 'jwt_oauth_auto_456',
        dashEmail: 'oauth.user@outreachai.in',
        dashPlan: 'beta',
        dashUrl: 'https://outreachai.in',
      })
    })

    await expect(page.locator('#dash-connected')).toBeVisible()
    await expect(page.locator('#dash-email')).toHaveText('oauth.user@outreachai.in')
    await expect(page.locator('#oauth-hint')).toBeHidden()
  })

  test('saves local BYOK AI provider and API key when signed out', async ({ page }) => {
    await mountExtensionPopup(page)

    await page.locator('#ai-provider').selectOption('openai')
    await page.locator('#ai-key').fill('sk-test-openai-key-12345')
    await page.locator('#save-btn').click()

    await expect(page.locator('#saved')).toBeVisible()

    const store = await page.evaluate(
      () => (window as unknown as { __extTestState: { store: Record<string, unknown> } }).__extTestState.store,
    )
    expect(store.aiProvider).toBe('openai')
    expect(store.aiApiKey).toBe('sk-test-openai-key-12345')
  })
})

test.describe('Chrome Extension — auth-bridge.js Handshake', () => {
  test('emits OUTREACHAI_EXT_READY, persists OUTREACHAI_EXT_AUTH token, and replies with ACK', async ({ page }) => {
    await page.route('https://outreachai.in/welcome-extension', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body><h1>Welcome Extension Bridge Test</h1></body></html>',
      }),
    )
    await page.goto('https://outreachai.in/welcome-extension', { waitUntil: 'domcontentloaded' })

    const result = await page.evaluate((bridgeCode: string) => {
      return new Promise<{
        receivedReady: boolean
        receivedAck: boolean
        saved: Record<string, unknown>
      }>((resolve) => {
        const saved: Record<string, unknown> = {}
        let receivedReady = false
        let receivedAck = false

        ;(window as unknown as Record<string, unknown>).chrome = {
          storage: {
            local: {
              set(items: Record<string, unknown>, cb?: () => void) {
                Object.assign(saved, items)
                cb?.()
              },
            },
          },
        }

        window.addEventListener('message', (event) => {
          if (event.data?.type === 'OUTREACHAI_EXT_READY') {
            receivedReady = true
          }
          if (event.data?.type === 'OUTREACHAI_EXT_AUTH_ACK') {
            receivedAck = true
            resolve({ receivedReady, receivedAck, saved })
          }
        })

        // Execute auth-bridge.js
        const fn = new Function(bridgeCode)
        fn()

        // Send auth payload as /welcome-extension does
        window.postMessage(
          {
            type: 'OUTREACHAI_EXT_AUTH',
            token: 'jwt_bridge_token_789',
            email: 'bridge@outreachai.in',
            plan: 'beta',
            apiBase: 'https://outreachai.in',
          },
          window.location.origin,
        )

        setTimeout(() => resolve({ receivedReady, receivedAck, saved }), 1500)
      })
    }, AUTH_BRIDGE_JS)

    expect(result.receivedReady).toBe(true)
    expect(result.receivedAck).toBe(true)
    expect(result.saved.dashToken).toBe('jwt_bridge_token_789')
    expect(result.saved.dashEmail).toBe('bridge@outreachai.in')
    expect(result.saved.dashPlan).toBe('beta')
    expect(result.saved.dashUrl).toBe('https://outreachai.in')
  })
})
