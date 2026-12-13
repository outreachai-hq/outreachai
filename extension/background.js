// Background service worker — handles 1-Click LinkedIn Autopilot, follow-up alarms, notifications, and AI API calls

// ─── Zero-Click Cookie Auto-Connect + Welcome on Install ─────────────────────
async function ensureAutoConnected() {
  const existing = await chrome.storage.local.get(['dashToken', 'dashEmail', 'dashUrl'])
  if (existing.dashToken) {
    return { connected: true, email: existing.dashEmail || '', dashUrl: existing.dashUrl || 'https://outreachai.in' }
  }

  for (const base of ['https://outreachai.in', 'http://localhost:3005', 'http://localhost:3000']) {
    try {
      const res = await fetch(`${base}/api/extension/session-token`, {
        method: 'POST',
        credentials: 'include',
      })
      if (res.ok) {
        const data = await res.json()
        if (data?.token) {
          const payload = {
            dashToken: data.token,
            dashEmail: data.email || '',
            dashPlan: data.plan || 'free',
            dashUrl: base,
          }
          await chrome.storage.local.set(payload)
          return { connected: true, email: payload.dashEmail, dashUrl: base }
        }
      }
    } catch {
      // try next base
    }
  }
  return { connected: false }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })
  const auto = await ensureAutoConnected()
  if (details.reason === 'install' && !auto.connected) {
    chrome.tabs.create({ url: 'https://outreachai.in/welcome-extension' })
  }
})

chrome.runtime.onStartup?.addListener(() => {
  chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })
  ensureAutoConnected().catch(() => {})
})

// ─── Helpers for 1-Click LinkedIn Autopilot ───────────────────────────────────
function normalizeActionItem(item) {
  if (!item) return null
  const id = item.actionId || item.id
  const profileId = (item.profileId || '').trim()
  const message = (item.message || '').trim()
  if (!id || !profileId || !message) return null
  const rawUrl = item.linkedinUrl || item.profileUrl || `https://www.linkedin.com/in/${profileId}`
  return {
    id,
    profileId,
    linkedinUrl: rawUrl,
    message,
    actionType: item.actionType === 'connection_request' ? 'connection_request' : 'chat_message',
    name: item.name || profileId,
  }
}

async function openOrUpdateWorkerTab(tabId, url, makeActive) {
  if (typeof tabId === 'number') {
    try {
      const updated = await chrome.tabs.update(tabId, {
        url,
        ...(makeActive ? { active: true } : {}),
      })
      if (updated?.id) return updated.id
    } catch {
      // Tab was closed by user — fall through and open a fresh one
    }
  }
  const created = await chrome.tabs.create({ url, active: makeActive !== false })
  return created.id ?? null
}

async function dispatchCurrentAutopilotLead() {
  const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
  if (!autopilotState || !autopilotState.active) return

  const queue = Array.isArray(autopilotState.queue) ? autopilotState.queue : []
  const idx = autopilotState.currentIndex || 0

  if (idx >= queue.length) {
    // Queue finished! Mark inactive, notify user, and open LinkedIn Messaging so replies sync automatically.
    await chrome.alarms.clear('autopilot_next')
    await chrome.alarms.clear('autopilot_watchdog')

    const finishedState = {
      ...autopilotState,
      active: false,
      completedAt: Date.now(),
    }
    await chrome.storage.local.set({ autopilotState: finishedState })

    try {
      chrome.notifications.create(`autopilot_done_${Date.now()}`, {
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: 'OutReachAI: LinkedIn DMs Sent!',
        message: `Automatically delivered ${finishedState.sent || 0} of ${queue.length} LinkedIn messages. Watching Inbox for replies!`,
        priority: 2,
      })
    } catch { /* ignore notification errors */ }

    if (typeof finishedState.workerTabId === 'number') {
      try {
        await chrome.tabs.update(finishedState.workerTabId, {
          url: 'https://www.linkedin.com/messaging/',
        })
      } catch { /* tab closed */ }
    }
    return
  }

  const currentItem = queue[idx]
  const cleanBase = String(currentItem.linkedinUrl || `https://www.linkedin.com/in/${currentItem.profileId}`).split('#')[0]
  const sep = cleanBase.includes('?') ? '&' : '?'
  const targetUrl = `${cleanBase}${sep}outreachai_auto=1&aid=${encodeURIComponent(currentItem.id)}`

  const workerTabId = await openOrUpdateWorkerTab(
    autopilotState.workerTabId,
    targetUrl,
    idx === 0,
  )

  await chrome.storage.local.set({
    autopilotState: {
      ...autopilotState,
      workerTabId,
      lastDispatchedAt: Date.now(),
    },
  })

  // 32-second safety watchdog so a broken profile never stalls the rest of the batch
  await chrome.alarms.create('autopilot_watchdog', { when: Date.now() + 32000 })
}

async function startAutopilotQueue(passedActions, makeFirstTabActive = true) {
  await ensureAutoConnected().catch(() => {})
  const { dashToken, dashUrl } = await chrome.storage.local.get(['dashToken', 'dashUrl'])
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
    } catch { /* ignore network errors */ }
  }

  const queue = rawList.map(normalizeActionItem).filter(Boolean)
  if (queue.length === 0) {
    return { ok: false, count: 0, error: 'No pending LinkedIn messages found in queue.' }
  }

  await chrome.alarms.clear('autopilot_next')
  await chrome.alarms.clear('autopilot_watchdog')
  await chrome.alarms.create('autopilot_reply_check', { periodInMinutes: 2 })

  let workerTabId = null
  if (!makeFirstTabActive) {
    const created = await chrome.tabs.create({ url: 'about:blank', active: false })
    workerTabId = created.id ?? null
  }

  await chrome.storage.local.set({
    autopilotState: {
      active: true,
      queue,
      currentIndex: 0,
      sent: 0,
      failed: 0,
      workerTabId,
      startedAt: Date.now(),
    },
  })

  await dispatchCurrentAutopilotLead()
  return { ok: true, count: queue.length }
}

async function stopAutopilotQueue() {
  await chrome.alarms.clear('autopilot_next')
  await chrome.alarms.clear('autopilot_watchdog')
  const { autopilotState } = await chrome.storage.local.get(['autopilotState'])
  if (autopilotState) {
    await chrome.storage.local.set({
      autopilotState: { ...autopilotState, active: false, stoppedAt: Date.now() },
    })
  }
  return { ok: true }
}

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
    } catch { /* non-fatal */ }
  }

  if (!autopilotState || !autopilotState.active) return { ok: true }

  if (stopAll) {
    await stopAutopilotQueue()
    return { ok: false, stopped: true }
  }

  const queue = Array.isArray(autopilotState.queue) ? autopilotState.queue : []
  const currentItem = queue[autopilotState.currentIndex || 0]
  // Ignore duplicate callbacks from the same step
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
    // Human-like 6s – 9.5s pacing between LinkedIn DMs to keep account safe
    const jitterMs = 6000 + Math.floor(Math.random() * 3500)
    await chrome.alarms.create('autopilot_next', { when: Date.now() + jitterMs })
  }

  return { ok: true, nextIndex, total: queue.length }
}

// ─── Runtime Message Router (Autopilot + AI Personalization) ──────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false

  if (msg.type === 'AUTO_CONNECT_CHECK') {
    ensureAutoConnected()
      .then((res) => sendResponse(res))
      .catch(() => sendResponse({ connected: false }))
    return true
  }

  if (msg.type === 'START_LINKEDIN_AUTOPILOT') {
    startAutopilotQueue(msg.actions, msg.background !== true)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || 'Failed to start autopilot' }))
    return true
  }

  if (msg.type === 'BOOTSTRAP_AUTOPILOT_FROM_TAB') {
    ;(async () => {
      try {
        await ensureAutoConnected().catch(() => {})
        const { dashToken, dashUrl, autopilotState } = await chrome.storage.local.get([
          'dashToken',
          'dashUrl',
          'autopilotState',
        ])
        if (autopilotState?.active && Array.isArray(autopilotState.queue) && autopilotState.queue.length > 0) {
          sendResponse({ ok: true, state: autopilotState })
          return
        }
        if (!dashToken || !dashUrl) {
          sendResponse({ ok: false, error: 'Missing dashboard token' })
          return
        }

        const res = await fetch(`${dashUrl.replace(/\/$/, '')}/api/linkedin-actions?limit=100`, {
          headers: { Authorization: `Bearer ${dashToken}` },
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

        // Reorder so the currently opened profile/action is index 0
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
          startedAt: Date.now(),
        }
        await chrome.alarms.clear('autopilot_next')
        await chrome.alarms.create('autopilot_watchdog', { when: Date.now() + 32000 })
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
    stopAutopilotQueue()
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

  if (msg.type !== 'AI_PERSONALIZE') return false;

  (async () => {
    const { profile, apiKey, provider, instruction } = msg;

    const baseContext = `Name: ${profile.name}\nRole: ${profile.headline}\nCompany: ${profile.company}\nAbout: ${profile.about || 'Not available'}\nRecent post: ${profile.recentPost || 'Not available'}`;

    const prompt = instruction
      ? `You are a LinkedIn outreach copywriter. ${instruction}. Apply this to the opening sentence of a cold outreach to:\n\n${baseContext}\n\nOutput ONLY the revised single sentence (max 25 words), nothing else.`
      : `You are a LinkedIn outreach expert. Write ONLY a single personalized opening sentence (max 25 words) for a cold outreach message to this person:\n\n${baseContext}\n\nRules:\n- Reference something SPECIFIC from their role, company, or about section\n- Sound human and warm, not salesy\n- Do NOT start with "I" or "Hi"\n- No generic phrases like "impressed by your profile"\n- Output ONLY the sentence, nothing else`;

    try {
      let text = '';

      if (provider === 'claude') {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
            'content-type': 'application/json'
          },
          body: JSON.stringify({
            model: 'claude-haiku-4-5-20251001',
            max_tokens: 80,
            messages: [{ role: 'user', content: prompt }]
          })
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error.message);
        text = data.content[0].text.trim();
      } else if (provider === 'gemini') {
        const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
          method: 'POST',
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'gemini-3.8-flash',
            input: prompt,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          throw new Error(data.error?.message || `Gemini error (${res.status})`);
        }
        const outputStep = [...(data.steps || [])].reverse().find(s => s.type === 'model_output');
        const textPart = (outputStep?.content || []).find(c => c.type === 'text');
        text = (textPart?.text || '').trim();
      } else {
        // OpenAI
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            max_tokens: 80,
            messages: [{ role: 'user', content: prompt }]
          })
        });
        const data = await res.json();
        if (data.error) throw new Error(data.error.message);
        text = data.choices[0].message.content.trim();
      }
      sendResponse({ ok: true, text });
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();

  return true; // keep message channel open for async response
});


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
    const { autopilotState, dashToken, dashUrl } = await chrome.storage.local.get([
      'autopilotState',
      'dashToken',
      'dashUrl',
    ])
    if (autopilotState?.active || !dashToken || !dashUrl) return
    try {
      const res = await fetch(`${dashUrl.replace(/\/$/, '')}/api/linkedin-actions?limit=50`, {
        headers: { Authorization: `Bearer ${dashToken}` },
      })
      if (res.ok) {
        const data = await res.json()
        if (Array.isArray(data.actions) && data.actions.length > 0) {
          await startAutopilotQueue(data.actions, false)
        }
      }
    } catch { /* non-fatal */ }
    return
  }

  if (!alarm.name.startsWith('followup_')) return;

  const profileId = alarm.name.replace('followup_', '');
  const data = await chrome.storage.local.get('contacts');
  const contacts = data.contacts || {};
  const contact = contacts[profileId];

  if (!contact) return;

  chrome.notifications.create(`notif_${profileId}`, {
    type: 'basic',
    iconUrl: 'icons/icon48.png',
    title: 'Follow-up Reminder',
    message: `Time to follow up with ${contact.name} at ${contact.company || 'their company'}`,
    buttons: [{ title: 'Open LinkedIn' }],
    priority: 2
  });
});

chrome.notifications.onButtonClicked.addListener((notifId, btnIndex) => {
  if (btnIndex === 0 && notifId.startsWith('notif_')) {
    const profileId = notifId.replace('notif_', '');
    chrome.tabs.create({ url: `https://www.linkedin.com/in/${profileId}/` });
  }
});
