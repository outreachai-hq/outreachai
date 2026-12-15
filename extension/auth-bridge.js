// Bridge between OutreachAI web pages (outreachai.in / localhost) and the Chrome Extension.
// 1. Proactively syncs the signed-in OutreachAI session on ANY outreachai.in page load (zero second login!).
// 2. Syncs signed extension JWTs on /welcome-extension AND silently on 1-click Auto-DM.
// 3. Relays 1-Click LinkedIn Autopilot start/stop commands directly to background.js.

(() => {
  const EXT_VERSION = '2.0'

  function canUseStorage() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return false
      if (chrome.runtime && 'id' in chrome.runtime && !chrome.runtime.id) return false
      return true
    } catch {
      return false
    }
  }

  function isRuntimeValid() {
    try {
      return typeof chrome !== 'undefined' && (!!chrome.runtime?.id || !!chrome.runtime?.sendMessage)
    } catch {
      return false
    }
  }

  async function mintAndStoreSameOriginSession(force = false) {
    if (!isRuntimeValid()) return null
    try {
      const existing = await chrome.storage.local.get([
        'dashToken',
        'dashIsSandbox',
        'dashSyncedAt',
        'dashEmail',
      ])
      const freshEnough =
        existing.dashToken &&
        !existing.dashIsSandbox &&
        Date.now() - Number(existing.dashSyncedAt || 0) < 6 * 3600_000

      if (!force && freshEnough) {
        return {
          ok: true,
          token: existing.dashToken,
          email: existing.dashEmail || '',
          apiBase: window.location.origin,
        }
      }

      // First try real cookie-authenticated session (same-origin sends SameSite=Lax cookies!)
      let res = await fetch('/api/extension/session-token', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      let isSandbox = false

      if (!res.ok && !existing.dashToken) {
        // Fallback to demo/sandbox workspace if browsing outreachai.in without signing in
        res = await fetch('/api/extension/session-token', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ allowDemoSandbox: true }),
        })
        isSandbox = true
      }

      if (!res.ok) return null
      const data = await res.json().catch(() => null)
      if (!data?.token) return null

      const payload = {
        dashToken: data.token,
        dashEmail: data.email || '',
        dashPlan: data.plan || 'free',
        dashUrl: window.location.origin || 'https://outreachai.in',
        dashIsSandbox: isSandbox,
        dashSyncedAt: Date.now(),
      }
      await chrome.storage.local.set(payload)
      return {
        ok: true,
        token: payload.dashToken,
        email: payload.dashEmail,
        apiBase: payload.dashUrl,
      }
    } catch {
      return null
    }
  }

  // Silently sync session whenever ANY outreachai.in page is open!
  void mintAndStoreSameOriginSession(false)

  // Allow background.js to request a fresh same-origin token from this open tab
  try {
    chrome.runtime?.onMessage?.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === 'MINT_SAME_ORIGIN_TOKEN') {
        mintAndStoreSameOriginSession(true)
          .then((r) => sendResponse(r || { ok: false }))
          .catch(() => sendResponse({ ok: false }))
        return true
      }
      return false
    })
  } catch {}

  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    if (event.origin !== window.location.origin) return

    const data = event.data
    if (!data || typeof data.type !== 'string') return

    if (data.type === 'OUTREACHAI_EXT_PING') {
      window.postMessage({ type: 'OUTREACHAI_EXT_PONG', version: EXT_VERSION }, window.location.origin)
      return
    }

    if (data.type === 'OUTREACHAI_EXT_AUTH' && data.token) {
      if (!canUseStorage()) return
      const payload = {
        dashToken: data.token,
        dashEmail: data.email || '',
        dashPlan: data.plan || 'free',
        dashUrl: data.apiBase || window.location.origin || 'https://outreachai.in',
        dashIsSandbox: false,
        dashSyncedAt: Date.now(),
      }
      chrome.storage.local.set(payload, () => {
        window.postMessage({ type: 'OUTREACHAI_EXT_AUTH_ACK', version: EXT_VERSION }, window.location.origin)
      })
      return
    }

    if (data.type === 'OUTREACHAI_START_AUTOPILOT') {
      if (!isRuntimeValid()) {
        window.postMessage(
          { type: 'OUTREACHAI_AUTOPILOT_ACK', ok: false, error: 'Extension context reloaded — please refresh this tab.' },
          window.location.origin,
        )
        return
      }

      const saveAndStart = () => {
        chrome.runtime.sendMessage(
          {
            type: 'START_LINKEDIN_AUTOPILOT',
            actions: Array.isArray(data.actions) ? data.actions : [],
          },
          (res) => {
            const runtimeErr = chrome.runtime.lastError?.message
            window.postMessage(
              {
                type: 'OUTREACHAI_AUTOPILOT_ACK',
                ok: !runtimeErr && res?.ok !== false,
                count: res?.count ?? (Array.isArray(data.actions) ? data.actions.length : 0),
                error: runtimeErr || res?.error || null,
                version: EXT_VERSION,
              },
              window.location.origin,
            )
          },
        )
      }

      if (data.token) {
        chrome.storage.local.set(
          {
            dashToken: data.token,
            dashEmail: data.email || '',
            dashPlan: data.plan || 'free',
            dashUrl: data.apiBase || window.location.origin || 'https://outreachai.in',
            dashIsSandbox: false,
            dashSyncedAt: Date.now(),
          },
          saveAndStart,
        )
      } else {
        saveAndStart()
      }
      return
    }

    if (data.type === 'OUTREACHAI_STOP_AUTOPILOT') {
      if (!isRuntimeValid()) return
      chrome.runtime.sendMessage({ type: 'STOP_LINKEDIN_AUTOPILOT' }, () => {
        window.postMessage({ type: 'OUTREACHAI_AUTOPILOT_STOPPED' }, window.location.origin)
      })
    }
  })

  window.postMessage({ type: 'OUTREACHAI_EXT_READY', version: EXT_VERSION }, window.location.origin)
})()
