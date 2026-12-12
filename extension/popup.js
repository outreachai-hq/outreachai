const API_BASE = 'https://outreachai.in'

function el(id) { return document.getElementById(id) }

// ── On load: restore saved settings ──────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  try {
    chrome.storage.local.get(['aiProvider', 'aiApiKey', 'dashToken', 'dashEmail', 'dashPlan', 'dashUrl'], (res) => {
      if (res.aiProvider && el('ai-provider')) el('ai-provider').value = res.aiProvider
      if (res.aiApiKey && el('ai-key'))        el('ai-key').value = res.aiApiKey
      if (res.dashUrl && el('open-dashboard-link')) {
        el('open-dashboard-link').href = `${res.dashUrl.replace(/\/$/, '')}/dashboard`
      }
      if (res.dashToken) showConnected(res.dashEmail)
      else showLogin()
    })

    // Auto-connect popup as soon as /welcome-extension writes dashToken via auth-bridge.js
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return
      if (changes.dashUrl?.newValue && el('open-dashboard-link')) {
        el('open-dashboard-link').href = `${changes.dashUrl.newValue.replace(/\/$/, '')}/dashboard`
      }
      if (changes.dashToken) {
        if (changes.dashToken.newValue) {
          const updatedEmail = changes.dashEmail?.newValue
          if (updatedEmail !== undefined) {
            showConnected(updatedEmail)
          } else {
            chrome.storage.local.get(['dashEmail'], (res) => showConnected(res.dashEmail))
          }
        } else {
          showLogin()
        }
      } else if (changes.dashEmail?.newValue && el('dash-connected')?.style.display === 'block') {
        if (el('dash-email')) el('dash-email').textContent = changes.dashEmail.newValue
      }
    })
  } catch { showLogin() }

  // ── Mode toggle (Login ↔ Sign Up) ───────────────────────────────────────────
  let mode = 'login'

  el('mode-login-btn')?.addEventListener('click', () => {
    mode = 'login'
    el('mode-login-btn').classList.add('active')
    el('mode-signup-btn').classList.remove('active')
    el('signup-name-row').style.display = 'none'
    el('connect-btn').textContent = 'Sign In'
    el('forgot-link').style.display = ''
    if (el('login-error')) el('login-error').style.display = 'none'
  })

  el('mode-signup-btn')?.addEventListener('click', () => {
    mode = 'signup'
    el('mode-signup-btn').classList.add('active')
    el('mode-login-btn').classList.remove('active')
    el('signup-name-row').style.display = 'block'
    el('connect-btn').textContent = 'Create Account'
    el('forgot-link').style.display = 'none'
    if (el('login-error')) el('login-error').style.display = 'none'
  })

  // ── OAuth buttons — open web app login page in a new tab ───────────────────
  function startOAuthFlow() {
    const hint = el('oauth-hint')
    if (hint) {
      hint.textContent = 'Complete sign-in in the opened tab — your extension will connect automatically.'
      hint.style.display = 'block'
    }
    chrome.tabs.create({ url: `${API_BASE}/login?source=extension` })
  }

  el('oauth-google')?.addEventListener('click', startOAuthFlow)

  el('oauth-github')?.addEventListener('click', startOAuthFlow)

  // ── Email connect / signup ───────────────────────────────────────────────────
  el('connect-btn')?.addEventListener('click', async () => {
    const email    = el('dash-email-input')?.value.trim()
    const password = el('dash-password-input')?.value
    const name     = el('dash-name-input')?.value.trim()
    const errEl    = el('login-error')
    const btn      = el('connect-btn')

    if (errEl) errEl.style.display = 'none'
    if (!email || !password) {
      if (errEl) { errEl.textContent = 'Enter email and password'; errEl.style.display = 'block' }
      return
    }
    if (mode === 'signup' && !name) {
      if (errEl) { errEl.textContent = 'Enter your full name'; errEl.style.display = 'block' }
      return
    }

    if (btn) { btn.textContent = mode === 'signup' ? 'Creating…' : 'Connecting…'; btn.disabled = true }

    try {
      if (mode === 'signup') {
        // Register then auto-login
        const regRes = await fetch(`${API_BASE}/api/extension/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, name }),
        })
        const regData = await regRes.json()
        if (!regRes.ok) {
          if (errEl) { errEl.textContent = regData.error || 'Registration failed'; errEl.style.display = 'block' }
          return
        }
        // Use the token returned directly from signup
        if (regData.token) {
          chrome.storage.local.set({ dashToken: regData.token, dashEmail: email, dashPlan: regData.plan || 'free', dashUrl: API_BASE })
          showConnected(email)
          return
        }
      }

      // Login (also used after signup if no token returned directly)
      const res  = await fetch(`${API_BASE}/api/extension/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = await res.json()

      if (!res.ok || !data.token) {
        if (errEl) { errEl.textContent = data.error || 'Invalid email or password'; errEl.style.display = 'block' }
        return
      }

      chrome.storage.local.set({ dashToken: data.token, dashEmail: email, dashPlan: data.plan || 'free', dashUrl: API_BASE })
      showConnected(email)
    } catch {
      if (errEl) { errEl.textContent = 'Could not reach dashboard — check your connection'; errEl.style.display = 'block' }
    } finally {
      if (btn) { btn.textContent = mode === 'signup' ? 'Create Account' : 'Sign In'; btn.disabled = false }
    }
  })

  // ── Disconnect ───────────────────────────────────────────────────────────────
  el('disconnect-btn')?.addEventListener('click', () => {
    chrome.storage.local.remove(['dashToken', 'dashEmail', 'dashPlan'])
    showLogin()
  })

  // ── 1-Click Autopilot controls in popup ──────────────────────────────────────
  function syncPopupAutopilotUi(state) {
    const startBtn = el('autopilot-start-btn')
    const stopBtn = el('autopilot-stop-btn')
    const statusMsg = el('autopilot-status-msg')
    if (!startBtn || !stopBtn || !statusMsg) return
    if (state?.active) {
      const total = Array.isArray(state.queue) ? state.queue.length : 0
      const idx = Math.min(total, (state.currentIndex || 0) + 1)
      startBtn.textContent = `⚡ Sending (${idx}/${total})…`
      startBtn.disabled = true
      stopBtn.style.display = 'block'
      statusMsg.textContent = `Delivered ${state.sent || 0} of ${total} DMs`
      statusMsg.style.display = 'block'
    } else {
      startBtn.textContent = '⚡ Auto-Send Queued DMs'
      startBtn.disabled = false
      stopBtn.style.display = 'none'
    }
  }

  chrome.storage.local.get(['autopilotState'], (res) => syncPopupAutopilotUi(res.autopilotState))
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.autopilotState) {
      syncPopupAutopilotUi(changes.autopilotState.newValue)
    }
  })

  el('autopilot-start-btn')?.addEventListener('click', () => {
    const statusMsg = el('autopilot-status-msg')
    if (statusMsg) { statusMsg.textContent = 'Checking OutreachAI queue…'; statusMsg.style.display = 'block' }
    chrome.runtime.sendMessage({ type: 'START_LINKEDIN_AUTOPILOT', actions: [] }, (res) => {
      if (!res?.ok && statusMsg) {
        statusMsg.textContent = res?.error || 'No queued DMs — click 1-Click Auto-Send on Lead Finder!'
      }
    })
  })

  el('autopilot-stop-btn')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_LINKEDIN_AUTOPILOT' })
  })

  // ── AI API key save ──────────────────────────────────────────────────────────
  el('save-btn')?.addEventListener('click', () => {
    const provider = el('ai-provider')?.value
    const key      = el('ai-key')?.value.trim()
    if (!key) return
    chrome.storage.local.set({ aiProvider: provider, aiApiKey: key }, () => {
      if (el('saved')) { el('saved').style.display = 'block'; setTimeout(() => { el('saved').style.display = 'none' }, 2000) }
    })
  })
})

// ── Helpers ───────────────────────────────────────────────────────────────────
function showConnected(email) {
  if (el('dash-connected')) el('dash-connected').style.display = 'block'
  if (el('dash-login'))     el('dash-login').style.display     = 'none'
  if (el('oauth-hint'))     el('oauth-hint').style.display     = 'none'
  if (el('dash-email'))     el('dash-email').textContent       = email || ''

  const badge = el('dash-plan-badge')
  if (badge) { badge.textContent = 'Beta — Free'; badge.className = 'plan-badge plan-pro' }

  if (el('ai-upgrade-msg'))    el('ai-upgrade-msg').style.display    = 'none'
  if (el('ai-controls'))       el('ai-controls').classList.remove('locked-overlay')
  if (el('ai-dashboard-note')) el('ai-dashboard-note').style.display = 'block'
  if (el('ai-local-key-section')) el('ai-local-key-section').style.display = 'none'
}

function showLogin() {
  if (el('dash-connected')) el('dash-connected').style.display = 'none'
  if (el('dash-login'))     el('dash-login').style.display     = 'block'
  if (el('ai-upgrade-msg')) el('ai-upgrade-msg').style.display = 'none'
  if (el('ai-controls'))    el('ai-controls').classList.remove('locked-overlay')
  if (el('ai-dashboard-note'))    el('ai-dashboard-note').style.display    = 'none'
  if (el('ai-local-key-section')) el('ai-local-key-section').style.display = 'block'
}
