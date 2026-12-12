// Bridge between the OutreachAI /welcome-extension page and chrome.storage.local.
// Receives the signed extension JWT via window.postMessage and persists it so
// the popup and LinkedIn content script connect automatically.

(() => {
  window.addEventListener('message', (event) => {
    if (event.source !== window) return
    if (event.origin !== window.location.origin) return

    const data = event.data
    if (!data || data.type !== 'OUTREACHAI_EXT_AUTH' || !data.token) return

    const payload = {
      dashToken: data.token,
      dashEmail: data.email || '',
      dashPlan: data.plan || 'free',
      dashUrl: data.apiBase || 'https://outreachai.in',
    }

    chrome.storage.local.set(payload, () => {
      window.postMessage({ type: 'OUTREACHAI_EXT_AUTH_ACK' }, window.location.origin)
    })
  })

  // Announce bridge presence in case the page loaded and dispatched before document_idle.
  window.postMessage({ type: 'OUTREACHAI_EXT_READY' }, window.location.origin)
})()
