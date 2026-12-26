// Background service worker (v2.0) — Zero-Login Auto-Auth, Cloud AI Proxy,
// 1-Click LinkedIn Autopilot, and Real-Time Reply Notifications.

const DEFAULT_BASE = 'https://outreachai.in'

async function ensureAutoConnected(forceRefresh = false) {
  const existing = await chrome.storage.local.get([
    'dashToken',
    'dashEmail',
    'dashUrl',
    'dashIsSandbox',
  ])

  if (!forceRefresh && existing.dashToken && !existing.dashIsSandbox) {
    return {
      connected: true,
      token: existing.dashToken,
      email: existing.dashEmail || '',
      dashUrl: existing.dashUrl || DEFAULT_BASE,
    }
  }

  // 1a. If an outreachai.in / localhost tab is already open, ask auth-bridge.js to mint same-origin token
  try {
    const openTabs = await chrome.tabs.query({
      url: ['https://outreachai.in/*', 'https://www.outreachai.in/*', 'http://localhost/*'],
    })
    for (const tab of openTabs || []) {
      if (typeof tab.id !== 'number') continue
      const tabRes = await chrome.tabs
        .sendMessage(tab.id, { type: 'MINT_SAME_ORIGIN_TOKEN' })
        .catch(() => null)
      if (tabRes?.ok && tabRes?.token) {
        return {
          connected: true,
          token: tabRes.token,
          email: tabRes.email || '',
          dashUrl: tabRes.apiBase || DEFAULT_BASE,
        }
      }
    }
  } catch {}

  // 1b. Try GET /api/extension/session-token with browser cookies
  for (const base of ['https://outreachai.in', 'http://localhost:3005', 'http://localhost:3000']) {
    try {
      const res = await fetch(`${base}/api/extension/session-token`, {
        method: 'GET',
        credentials: 'include',
      })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        if (data?.token) {
          const payload = {
            dashToken: data.token,
            dashEmail: data.email || '',
            dashPlan: data.plan || 'free',
            dashUrl: base,
            dashIsSandbox: false,
            dashSyncedAt: Date.now(),
          }
          await chrome.storage.local.set(payload)
          return {
            connected: true,
            token: payload.dashToken,
            email: payload.dashEmail,
            dashUrl: base,
          }
        }
      }
    } catch {
      // try next base
    }
  }

  // 2. If we already have a working sandbox token and aren't forcing refresh, keep using it
  if (!forceRefresh && existing.dashToken) {
    return {
      connected: true,
      token: existing.dashToken,
      email: existing.dashEmail || '',
      dashUrl: existing.dashUrl || DEFAULT_BASE,
    }
  }

  // 3. Fallback: auto-provision session token via Cloud Sandbox so user is NEVER blocked by login or API keys
  for (const base of ['https://outreachai.in', 'http://localhost:3005', 'http://localhost:3000']) {
    try {
      const res = await fetch(`${base}/api/extension/session-token`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allowDemoSandbox: true }),
      })
      if (res.ok) {
        const data = await res.json().catch(() => null)
        if (data?.token) {
          const payload = {
            dashToken: data.token,
            dashEmail: data.email || '',
            dashPlan: data.plan || 'free',
            dashUrl: base,
            dashIsSandbox: true,
            dashSyncedAt: Date.now(),
          }
          await chrome.storage.local.set(payload)
          return {
            connected: true,
            token: payload.dashToken,
            email: payload.dashEmail,
            dashUrl: base,
          }
        }
      }
    } catch {
      // try next base
    }
  }

  return { connected: false, token: null, dashUrl: DEFAULT_BASE }
}

async function callOutreachApi({ path, method = 'POST', body }) {
  let auth = await ensureAutoConnected(false)
  const baseUrl = (auth.dashUrl || DEFAULT_BASE).replace(/\/$/, '')

  const doFetch = async (token) => {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined && method !== 'GET' ? { body: JSON.stringify(body) } : {}),
    })
  }

  let res = await doFetch(auth.token)
  if (res.status === 401) {
    auth = await ensureAutoConnected(true)
    if (auth.token) {
      res = await doFetch(auth.token)
    }
  }

  const data = await res.json().catch(() => ({}))

  // Notify user immediately if `/api/inbox/sync` detected a brand-new LinkedIn reply!
  if (path === '/api/inbox/sync' && res.ok && Number(data?.newRepliesCount) > 0) {
    const firstReply = Array.isArray(data.newReplies) ? data.newReplies[0] : null
    if (firstReply) {
      try {
        chrome.notifications.create(`li_reply_${Date.now()}`, {
          type: 'basic',
          iconUrl: 'icons/icon48.png',
          title: `💬 LinkedIn Reply: ${firstReply.participantName || firstReply.profileId}`,
          message: String(firstReply.lastMessage || 'New reply synced to your OutreachAI Inbox!').slice(0, 120),
          buttons: [{ title: 'Open OutreachAI Inbox' }],
          priority: 2,
        })
      } catch {}
    }
  }

  return { ok: res.ok, status: res.status, data, dashUrl: baseUrl }
}

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })
  await ensureAutoConnected(false).catch(() => {})
})

chrome.runtime.onStartup?.addListener(() => {
  chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })
  ensureAutoConnected(false).catch(() => {})
})

// ─── Helpers for 1-Click LinkedIn Autopilot ───────────────────────────────────
function normalizeActionItem(item) {
  if (!item) return null
  const id = item.actionId || item.id
  const profileId = (item.profileId || '').trim()
  const message = (item.message || '').trim()
  const actionType = item.actionType === 'connection_request' ? 'connection_request' : 'chat_message'
  // Connection requests go out without a note, so they don't need a message.
  if (!id || !profileId || (!message && actionType !== 'connection_request')) return null
  const rawUrl = item.linkedinUrl || item.profileUrl || `https://www.linkedin.com/in/${profileId}`
  return {
    id,
    profileId,
    linkedinUrl: rawUrl,
    message,
    actionType,
    name: item.name || profileId,
  }
}

// Per-lead time limit: up to 20s waiting for the window to be visible, ~11s for
// the profile to load and ~13s for the invite dialog + confirmation.
const AUTOPILOT_STEP_TIMEOUT_MS = 60000
// After the user stops the run or closes the worker window, the 2-minute
// background check must not pop the window straight back up.
const USER_STOP_PAUSE_MS = 30 * 60 * 1000

// LinkedIn only works reliably in a tab that is on screen, so the autopilot runs
// in its own window (brought to the front once, at the start of a run) instead
// of a hidden background tab. The window closes itself when the run is done.
async function createWorkerWindow(url = 'about:blank') {
  const win = await chrome.windows.create({ url, focused: true, type: 'normal', width: 1180, height: 900 })
  return { windowId: win?.id ?? null, tabId: win?.tabs?.[0]?.id ?? null }
}

async function closeWorkerWindow(state) {
  if (state?.workerWindowOwned && typeof state.workerWindowId === 'number') {
    try {
      await chrome.windows.remove(state.workerWindowId)
    } catch {}
  }
}

async function openOrUpdateWorkerTab(state, url) {
  if (typeof state.workerTabId === 'number') {
    try {
      const updated = await chrome.tabs.update(state.workerTabId, { url })
      if (updated?.id) {
        return { workerTabId: updated.id, workerWindowId: state.workerWindowId, workerWindowOwned: state.workerWindowOwned }
      }
    } catch {}
  }
  const created = await createWorkerWindow(url)
  return { workerTabId: created.tabId, workerWindowId: created.windowId, workerWindowOwned: true }
}

async function dispatchCurrentAutopilotLead() {
  const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
  if (!autopilotState || !autopilotState.active) return

  const queue = Array.isArray(autopilotState.queue) ? autopilotState.queue : []
  const idx = autopilotState.currentIndex || 0

  if (idx >= queue.length) {
    await chrome.alarms.clear('autopilot_next')
    await chrome.alarms.clear('autopilot_watchdog')

    const finishedState = {
      ...autopilotState,
      active: false,
      completedAt: Date.now(),
    }
    await chrome.storage.local.set({ autopilotState: finishedState })

    const failed = finishedState.failed || 0
    try {
      chrome.notifications.create(`autopilot_done_${Date.now()}`, {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: 'OutreachAI: LinkedIn run finished',
        message: `Done ${finishedState.sent || 0} of ${queue.length}.${failed ? ` ${failed} skipped — see Automate Agent for the reason.` : ''}`,
        priority: 2,
      })
    } catch {}

    if (finishedState.workerWindowOwned) {
      // Leave the "All done" message on screen for a moment, then close.
      await new Promise((r) => setTimeout(r, 2500))
      await closeWorkerWindow(finishedState)
    } else if (typeof finishedState.workerTabId === 'number') {
      try {
        await chrome.tabs.update(finishedState.workerTabId, {
          url: 'https://www.linkedin.com/messaging/',
        })
      } catch {}
    }
    return
  }

  const currentItem = queue[idx]
  const cleanBase = String(currentItem.linkedinUrl || `https://www.linkedin.com/in/${currentItem.profileId}`).split('#')[0]
  const sep = cleanBase.includes('?') ? '&' : '?'
  const targetUrl = `${cleanBase}${sep}outreachai_auto=1&aid=${encodeURIComponent(currentItem.id)}`

  const worker = await openOrUpdateWorkerTab(autopilotState, targetUrl)

  await chrome.storage.local.set({
    autopilotState: {
      ...autopilotState,
      ...worker,
      lastDispatchedAt: Date.now(),
    },
  })

  await chrome.alarms.create('autopilot_watchdog', { when: Date.now() + AUTOPILOT_STEP_TIMEOUT_MS })
}

async function startAutopilotQueue(passedActions) {
  const auth = await ensureAutoConnected(false).catch(() => ({ token: null, dashUrl: DEFAULT_BASE }))
  const dashToken = auth?.token
  const dashUrl = auth?.dashUrl || DEFAULT_BASE
  let rawList = Array.isArray(passedActions) ? passedActions : []

  if (rawList.length === 0 && dashToken && dashUrl) {
    try {
      const res = await fetch(`${dashUrl.replace(/\/$/, '')}/api/linkedin-actions?limit=100`, {
        headers: { Authorization: `Bearer ${dashToken}` },
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.actions)) rawList = data.actions
      }
    } catch {}
  }

  const queue = rawList.map(normalizeActionItem).filter(Boolean)
  if (queue.length === 0) {
    return { ok: false, count: 0, error: 'No pending LinkedIn messages found in queue.' }
  }

  await chrome.alarms.clear('autopilot_next')
  await chrome.alarms.clear('autopilot_watchdog')
  await chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })

  // A new run replaces any previous worker window.
  const { autopilotState: previous } = await chrome.storage.local.get(['autopilotState'])
  if (previous) {
    await chrome.storage.local.set({ autopilotState: { ...previous, active: false } })
    await closeWorkerWindow(previous)
  }

  const worker = await createWorkerWindow()

  await chrome.storage.local.set({
    autopilotPausedUntil: 0,
    autopilotState: {
      active: true,
      queue,
      currentIndex: 0,
      sent: 0,
      failed: 0,
      workerTabId: worker.tabId,
      workerWindowId: worker.windowId,
      workerWindowOwned: true,
      startedAt: Date.now(),
    },
  })

  await dispatchCurrentAutopilotLead()
  return { ok: true, count: queue.length }
}

async function stopAutopilotQueue(pauseMs = 0) {
  await chrome.alarms.clear('autopilot_next')
  await chrome.alarms.clear('autopilot_watchdog')
  const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
  if (autopilotState) {
    await chrome.storage.local.set({
      autopilotState: { ...autopilotState, active: false, stoppedAt: Date.now() },
    })
  }
  if (pauseMs > 0) {
    await chrome.storage.local.set({ autopilotPausedUntil: Date.now() + pauseMs })
  }
  return { ok: true }
}

// The user closed the worker window mid-run: treat it as "stop".
chrome.windows.onRemoved.addListener(async (windowId) => {
  const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
  if (autopilotState?.active && autopilotState.workerWindowId === windowId) {
    await stopAutopilotQueue(USER_STOP_PAUSE_MS)
  }
})

async function handleAutopilotStepDone({ actionId, ok, error, stopAll }) {
  await chrome.alarms.clear('autopilot_watchdog')
  const { autopilotState, dashToken, dashUrl } = await chrome.storage.local.get([
    'autopilotState',
    'dashToken',
    'dashUrl',
  ])

  if (actionId && dashToken && dashUrl) {
    try {
      await fetch(`${dashUrl.replace(/\/$/, '')}/api/linkedin-actions/${encodeURIComponent(actionId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${dashToken}`,
        },
        body: JSON.stringify({
          status: ok ? 'done' : 'failed',
          ...(error ? { error } : {}),
        }),
      })
    } catch {}
  }

  if (!autopilotState || !autopilotState.active) return { ok: true }

  if (stopAll) {
    // Weekly invite limit: wait a day before the background check retries.
    const pauseMs = /weekly/i.test(error || '') ? 24 * 60 * 60 * 1000 : USER_STOP_PAUSE_MS
    await stopAutopilotQueue(pauseMs)
    return { ok: false, stopped: true }
  }

  const queue = Array.isArray(autopilotState.queue) ? autopilotState.queue : []
  const currentItem = queue[autopilotState.currentIndex || 0]
  if (currentItem && actionId && currentItem.id !== actionId) {
    return { ok: true, duplicate: true }
  }

  const nextIndex = (autopilotState.currentIndex || 0) + 1
  const nextState = {
    ...autopilotState,
    currentIndex: nextIndex,
    sent: (autopilotState.sent || 0) + (ok ? 1 : 0),
    failed: (autopilotState.failed || 0) + (ok ? 0 : 1),
  }
  await chrome.storage.local.set({ autopilotState: nextState })

  if (nextIndex >= queue.length) {
    await chrome.alarms.create('autopilot_next', { when: Date.now() + 2000 })
  } else {
    const jitterMs = 6000 + Math.floor(Math.random() * 3500)
    await chrome.alarms.create('autopilot_next', { when: Date.now() + jitterMs })
  }

  return { ok: true, nextIndex, total: queue.length }
}

// ─── Runtime Message Router ───────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false

  if (msg.type === 'AUTO_CONNECT_CHECK') {
    ensureAutoConnected(Boolean(msg.force))
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ connected: false }))
    return true
  }

  if (msg.type === 'EXTENSION_API_CALL') {
    callOutreachApi({
      path: msg.path,
      method: msg.method || 'POST',
      body: msg.body,
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Network error' }))
    return true
  }

  if (msg.type === 'START_LINKEDIN_AUTOPILOT') {
    startAutopilotQueue(msg.actions)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed to start autopilot' }))
    return true
  }

  if (msg.type === 'BOOTSTRAP_AUTOPILOT_FROM_TAB') {
    ;(async () => {
      try {
        const auth = await ensureAutoConnected(false)
        const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
        if (autopilotState?.active && Array.isArray(autopilotState.queue) && autopilotState.queue.length > 0) {
          sendResponse({ ok: true, state: autopilotState })
          return
        }
        if (!auth.token || !auth.dashUrl) {
          sendResponse({ ok: false, error: 'Missing dashboard token' })
          return
        }

        const res = await fetch(`${auth.dashUrl.replace(/\/$/, '')}/api/linkedin-actions?limit=100`, {
          headers: { Authorization: `Bearer ${auth.token}` },
        })
        if (!res.ok) {
          sendResponse({ ok: false, error: `Queue fetch failed (${res.status})` })
          return
        }
        const data = await res.json()
        const queue = (Array.isArray(data.actions) ? data.actions : [])
          .map(normalizeActionItem)
          .filter(Boolean)

        if (queue.length === 0) {
          sendResponse({ ok: false, error: 'No pending LinkedIn actions found' })
          return
        }

        const aid = msg.currentActionId
        const matchIdx = aid ? queue.findIndex((q) => q.id === aid) : -1
        if (matchIdx > 0) {
          const [matched] = queue.splice(matchIdx, 1)
          queue.unshift(matched)
        }

        const state = {
          active: true,
          queue,
          currentIndex: 0,
          sent: 0,
          failed: 0,
          workerTabId: sender?.tab?.id ?? null,
          // A tab the user opened: never close its window when the run ends.
          workerWindowId: sender?.tab?.windowId ?? null,
          workerWindowOwned: false,
          startedAt: Date.now(),
        }
        await chrome.alarms.clear('autopilot_next')
        await chrome.alarms.create('autopilot_watchdog', { when: Date.now() + AUTOPILOT_STEP_TIMEOUT_MS })
        await chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })
        await chrome.storage.local.set({ autopilotState: state })
        sendResponse({ ok: true, state })
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Bootstrap failed' })
      }
    })()
    return true
  }

  if (msg.type === 'STOP_LINKEDIN_AUTOPILOT') {
    stopAutopilotQueue(USER_STOP_PAUSE_MS)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message }))
    return true
  }

  if (msg.type === 'AUTOPILOT_STEP_DONE') {
    handleAutopilotStepDone(msg)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message }))
    return true
  }

  return false
})

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'autopilot_next') {
    await dispatchCurrentAutopilotLead()
    return
  }

  if (alarm.name === 'autopilot_watchdog') {
    const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
    if (autopilotState?.active) {
      const currentItem = (autopilotState.queue || [])[autopilotState.currentIndex || 0]
      await handleAutopilotStepDone({
        actionId: currentItem?.id,
        ok: false,
        error: 'Timed out waiting for LinkedIn profile to respond',
      })
    }
    return
  }

  if (alarm.name === 'autopilot_reply_check') {
    const { autopilotState, dashToken, dashUrl, autopilotPausedUntil } = await chrome.storage.local.get([
      'autopilotState',
      'dashToken',
      'dashUrl',
      'autopilotPausedUntil',
    ])
    if (autopilotState?.active || !dashToken || !dashUrl) return
    if (typeof autopilotPausedUntil === 'number' && autopilotPausedUntil > Date.now()) return
    try {
      const res = await fetch(`${dashUrl.replace(/\/$/, '')}/api/linkedin-actions?limit=50`, {
        headers: { Authorization: `Bearer ${dashToken}` },
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.actions) && data.actions.length > 0) {
          await startAutopilotQueue(data.actions)
        }
      }
    } catch {}
    return
  }

  if (!alarm.name.startsWith('followup_')) return
  const profileId = alarm.name.replace('followup_', '')
  const data = await chrome.storage.local.get('contacts')
  const contacts = data.contacts || {}
  const contact = contacts[profileId]
  if (!contact) return

  chrome.notifications.create(`notif_${profileId}`, {
    type: 'basic',
    iconUrl: 'icons/icon48.png',
    title: 'Follow-up Reminder',
    message: `Time to follow up with ${contact.name}${contact.company ? ` at ${contact.company}` : ''}`,
    buttons: [{ title: 'Open LinkedIn' }],
    priority: 2,
  })
})

chrome.notifications.onButtonClicked.addListener(async (notifId, btnIndex) => {
  if (btnIndex === 0 && notifId.startsWith('li_reply_')) {
    const { dashUrl } = await chrome.storage.local.get(['dashUrl'])
    chrome.tabs.create({ url: `${(dashUrl || DEFAULT_BASE).replace(/\/$/, '')}/inbox` })
    return
  }
  if (btnIndex === 0 && notifId.startsWith('notif_')) {
    const profileId = notifId.replace('notif_', '')
    chrome.tabs.create({ url: `https://www.linkedin.com/in/${profileId}/` })
  }
})
