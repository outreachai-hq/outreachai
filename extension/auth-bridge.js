// Bridge between OutreachAI web pages (outreachai.in / localhost) and the Chrome Extension.
// 1. Syncs signed extension JWTs on /welcome-extension AND silently on 1-click Auto-DM.
// 2. Relays 1-Click LinkedIn Autopilot start/stop commands directly to background.js.

(() => {
  const EXT_VERSION = '1.9'

  function isRuntimeValid() {
    try {
      return typeof chrome !== 'undefined' && !!chrome.runtime?.id
    } catch {
      return false
    }
  }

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
      if (!isRuntimeValid()) return
      const payload = {
        dashToken: data.token,
        dashEmail: data.email || '',
        dashPlan: data.plan || 'free',
        dashUrl: data.apiBase || window.location.origin || 'https://outreachai.in',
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

  // Announce bridge presence immediately on load
  window.postMessage({ type: 'OUTREACHAI_EXT_READY', version: EXT_VERSION }, window.location.origin)
})()
