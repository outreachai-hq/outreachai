const API_BASE = 'https://outreachai.in'

function el(id) { return document.getElementById(id) }

function bindDashboardLinks(rawBaseUrl) {
  const baseUrl = (rawBaseUrl || API_BASE).replace(/\/$/, '')
  if (el('open-dashboard-link')) {
    el('open-dashboard-link').href = `${baseUrl}/leads/linkedin-finder`
  }
  if (el('open-wa-hub-link')) {
    el('open-wa-hub-link').href = `${baseUrl}/whatsapp`
  }
}

document.addEventListener('DOMContentLoaded', () => {
  let activeProspect = { leadName: '', company: '' }

  chrome.storage.local.get(['aiProvider', 'aiApiKey', 'dashToken', 'dashEmail', 'dashPlan', 'dashUrl'], (res) => {
    if (res.aiProvider && el('ai-provider')) el('ai-provider').value = res.aiProvider
    if (res.aiApiKey && el('ai-key')) el('ai-key').value = res.aiApiKey
    bindDashboardLinks(res.dashUrl)

    if (res.dashToken) {
      showConnected(res.dashEmail, res.dashPlan)
    } else {
      // Zero-click auto-connect using user's existing OutreachAI browser session!
      chrome.runtime.sendMessage({ type: 'AUTO_CONNECT_CHECK' }, (autoRes) => {
        if (autoRes?.connected) {
          chrome.storage.local.get(['dashEmail', 'dashPlan', 'dashUrl'], (fresh) => {
            bindDashboardLinks(fresh.dashUrl)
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
    if (changes.dashUrl) {
      bindDashboardLinks(changes.dashUrl.newValue)
    }
    if (changes.dashToken) {
      if (changes.dashToken.newValue) {
        chrome.storage.local.get(['dashEmail', 'dashPlan', 'dashUrl'], (res) => {
          bindDashboardLinks(res.dashUrl)
          showConnected(res.dashEmail, res.dashPlan)
        })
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

  // Auto-populate LinkedIn prospect name/company/phone if active tab is on LinkedIn
  try {
    chrome.tabs?.query?.({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0]
      if (!tab?.id || !tab.url?.includes('linkedin.com')) return
      chrome.tabs.sendMessage(tab.id, { type: 'GET_LINKEDIN_PROSPECT_INFO' }, (info) => {
        if (!info) return
        activeProspect = {
          leadName: String(info.fullName || info.firstName || '').trim(),
          company: String(info.company || '').trim(),
        }
        if (info.phone && el('wa-phone-input') && !el('wa-phone-input').value) {
          el('wa-phone-input').value = info.phone
        }
        if (info.firstName && el('wa-msg-input') && !el('wa-msg-input').value) {
          el('wa-msg-input').value = `Hi ${info.firstName}! Saw your profile${info.company ? ` at ${info.company}` : ''} — open to a quick 15-min chat this week?`
        }
      })
    })
  } catch {}

  el('wa-send-btn')?.addEventListener('click', async () => {
    const phone = el('wa-phone-input')?.value?.trim() || ''
    const message = el('wa-msg-input')?.value?.trim() || ''
    const statusEl = el('wa-status-msg')
    const btn = el('wa-send-btn')

    if (!phone || !message) {
      if (statusEl) {
        statusEl.textContent = 'Enter recipient phone (with country code) and message.'
        statusEl.style.color = '#dc2626'
        statusEl.style.display = 'block'
      }
      return
    }

    chrome.storage.local.get(['dashToken', 'dashUrl'], async (store) => {
      const base = (store.dashUrl || API_BASE).replace(/\/$/, '')
      bindDashboardLinks(base)
      if (btn) { btn.disabled = true; btn.textContent = 'Sending…' }
      try {
        const res = await fetch(`${base}/api/extension/whatsapp`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(store.dashToken ? { Authorization: `Bearer ${store.dashToken}` } : {}),
          },
          body: JSON.stringify({
            toPhone: phone,
            message,
            ...(activeProspect.leadName ? { leadName: activeProspect.leadName } : {}),
            ...(activeProspect.company ? { company: activeProspect.company } : {}),
          }),
        })
        const json = await res.json().catch(() => ({}))
        const payload = json?.data
        if (res.ok && payload) {
          if (!payload.ok && payload.waMeUrl) {
            chrome.tabs?.create?.({ url: payload.waMeUrl })
          }
          if (el('wa-msg-input')) el('wa-msg-input').value = ''
          if (statusEl) {
            statusEl.textContent = payload.ok
              ? '✅ Sent directly via connected WhatsApp!'
              : '✅ Opened in WhatsApp & logged to Unified Inbox!'
            statusEl.style.color = '#166534'
            statusEl.style.display = 'block'
          }
        } else {
          const apiErr = json?.error || `Failed to send WhatsApp (HTTP ${res.status})`
          if (statusEl) {
            statusEl.textContent = `⚠️ ${apiErr}`
            statusEl.style.color = '#dc2626'
            statusEl.style.display = 'block'
          }
        }
      } catch (err) {
        const digits = phone.replace(/\D/g, '')
        if (digits.length >= 7 && digits.length <= 15) {
          chrome.tabs?.create?.({ url: `https://wa.me/${digits}?text=${encodeURIComponent(message)}` })
          if (statusEl) {
            statusEl.textContent = '⚠️ Dashboard unreachable — opened directly in WhatsApp.'
            statusEl.style.color = '#d97706'
            statusEl.style.display = 'block'
          }
        } else if (statusEl) {
          statusEl.textContent = `⚠️ ${err?.message || 'Could not reach OutreachAI dashboard'}`
          statusEl.style.color = '#dc2626'
          statusEl.style.display = 'block'
        }
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '💬 Send WhatsApp & Log Inbox' }
      }
    })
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
