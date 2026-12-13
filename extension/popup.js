const API_BASE = 'https://outreachai.in'

function el(id) { return document.getElementById(id) }

document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get(['aiProvider', 'aiApiKey', 'dashToken', 'dashEmail', 'dashPlan', 'dashUrl'], (res) => {
    if (res.aiProvider && el('ai-provider')) el('ai-provider').value = res.aiProvider
    if (res.aiApiKey && el('ai-key')) el('ai-key').value = res.aiApiKey
    if (res.dashUrl && el('open-dashboard-link')) {
      el('open-dashboard-link').href = `${res.dashUrl.replace(/\/$/, '')}/leads/linkedin-finder`
    }

    if (res.dashToken) {
      showConnected(res.dashEmail, res.dashPlan)
    } else {
      // Zero-click auto-connect using user's existing OutreachAI browser session!
      chrome.runtime.sendMessage({ type: 'AUTO_CONNECT_CHECK' }, (autoRes) => {
        if (autoRes?.connected) {
          chrome.storage.local.get(['dashEmail', 'dashPlan', 'dashUrl'], (fresh) => {
            if (fresh.dashUrl && el('open-dashboard-link')) {
              el('open-dashboard-link').href = `${fresh.dashUrl.replace(/\/$/, '')}/leads/linkedin-finder`
            }
            showConnected(fresh.dashEmail, fresh.dashPlan)
          })
        } else {
          showLogin()
        }
      })
    }
  })

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return
    if (changes.dashToken) {
      if (changes.dashToken.newValue) {
        chrome.storage.local.get(['dashEmail', 'dashPlan'], (res) => showConnected(res.dashEmail, res.dashPlan))
      } else {
        showLogin()
      }
    }
    if (changes.autopilotState) {
      syncPopupAutopilotUi(changes.autopilotState.newValue)
    }
  })

  // 1-Click Connect button — opens /welcome-extension which auto-links in 1 second!
  el('one-click-connect-btn')?.addEventListener('click', () => {
    const hint = el('oauth-hint')
    if (hint) {
      hint.textContent = 'Opening OutReachAI — connects automatically once signed in!'
      hint.style.display = 'block'
    }
    chrome.tabs.create({ url: `${API_BASE}/welcome-extension` })
  })

  // Fallback Email/Password login
  el('connect-btn')?.addEventListener('click', async () => {
    const email = el('dash-email-input')?.value.trim()
    const password = el('dash-password-input')?.value
    const errEl = el('login-error')
    const btn = el('connect-btn')

    if (errEl) errEl.style.display = 'none'
    if (!email || !password) {
      if (errEl) { errEl.textContent = 'Enter email and password'; errEl.style.display = 'block' }
      return
    }

    if (btn) { btn.textContent = 'Signing in…'; btn.disabled = true }
    try {
      const res = await fetch(`${API_BASE}/api/extension/auth`, {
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
      showConnected(email, data.plan)
    } catch {
      if (errEl) { errEl.textContent = 'Could not reach OutReachAI — check connection'; errEl.style.display = 'block' }
    } finally {
      if (btn) { btn.textContent = 'Sign In'; btn.disabled = false }
    }
  })

  el('disconnect-btn')?.addEventListener('click', () => {
    chrome.storage.local.remove(['dashToken', 'dashEmail', 'dashPlan'])
    showLogin()
  })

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
      statusMsg.textContent = `Delivered ${state.sent || 0} of ${total} LinkedIn DMs`
      statusMsg.style.display = 'block'
    } else {
      startBtn.textContent = '⚡ Auto-Send Queued DMs'
      startBtn.disabled = false
      stopBtn.style.display = 'none'
    }
  }

  chrome.storage.local.get(['autopilotState'], (res) => syncPopupAutopilotUi(res.autopilotState))

  el('autopilot-start-btn')?.addEventListener('click', () => {
    const statusMsg = el('autopilot-status-msg')
    if (statusMsg) { statusMsg.textContent = 'Starting LinkedIn Auto-Send…'; statusMsg.style.display = 'block' }
    chrome.runtime.sendMessage({ type: 'START_LINKEDIN_AUTOPILOT', actions: [] }, (res) => {
      if (!res?.ok && statusMsg) {
        statusMsg.textContent = res?.error || 'No queued DMs yet — click 1-Click Auto-Send on Lead Finder!'
      }
    })
  })

  el('autopilot-stop-btn')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'STOP_LINKEDIN_AUTOPILOT' })
  })

  el('save-btn')?.addEventListener('click', () => {
    const provider = el('ai-provider')?.value
    const key = el('ai-key')?.value.trim()
    if (!key) return
    chrome.storage.local.set({ aiProvider: provider, aiApiKey: key }, () => {
      if (el('saved')) { el('saved').style.display = 'block'; setTimeout(() => { el('saved').style.display = 'none' }, 2000) }
    })
  })
})

function showConnected(email, plan) {
  if (el('dash-checking')) el('dash-checking').style.display = 'none'
  if (el('dash-connected')) el('dash-connected').style.display = 'block'
  if (el('dash-login')) el('dash-login').style.display = 'none'
  if (el('dash-email')) el('dash-email').textContent = email || 'Signed in'
  if (el('dash-plan-badge')) el('dash-plan-badge').textContent = `${plan || 'free'} plan`
  if (el('ai-dashboard-note')) el('ai-dashboard-note').style.display = 'block'
}

function showLogin() {
  if (el('dash-checking')) el('dash-checking').style.display = 'none'
  if (el('dash-connected')) el('dash-connected').style.display = 'none'
  if (el('dash-login')) el('dash-login').style.display = 'block'
  if (el('ai-dashboard-note')) el('ai-dashboard-note').style.display = 'none'
}
