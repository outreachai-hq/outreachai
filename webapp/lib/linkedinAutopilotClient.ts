export interface QueuedAutopilotItem {
  actionId: string
  leadId: string
  name: string
  company: string | null
  profileId: string
  linkedinUrl: string
  message: string
  actionType: 'chat_message' | 'connection_request'
}

export interface AutopilotBatchState {
  queuedItems: QueuedAutopilotItem[]
  meetingUrl: string
  extensionStarted: boolean
  tabLaunchedDirectly?: boolean
  extensionError?: string | null
  startedAt: number
}

export const ONE_CLICK_DEFAULT_DM_TEMPLATE =
  "Hi {{firstName}}, noticed what you're building at {{company}}. Would love to connect & share a quick idea — open to a 15-min chat? {{meetingLink}}"

/**
 * Note sent with a connection request from a lead list. Kept well under LinkedIn's
 * 200-character limit for free accounts and with no link: the meeting link goes out
 * in the follow-up once they accept or reply.
 */
export const ONE_CLICK_DEFAULT_CONNECT_TEMPLATE =
  "Hi {{firstName}}, came across your work at {{company}} and would love to connect and swap notes."

const SESSION_STORAGE_KEY = 'outreachai_active_autopilot_batch_v1'

let bridgeReady = false
if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return
    if (
      event.data?.type === 'OUTREACHAI_EXT_READY' ||
      event.data?.type === 'OUTREACHAI_EXT_PONG'
    ) {
      bridgeReady = true
    }
  })
  // Ping once in case auth-bridge loaded before this module hydrated
  try {
    window.postMessage({ type: 'OUTREACHAI_EXT_PING' }, window.location.origin)
  } catch {
    // ignore
  }
}

export function saveAutopilotBatchToSession(batch: AutopilotBatchState | null): void {
  if (typeof window === 'undefined') return
  try {
    if (!batch) window.sessionStorage.removeItem(SESSION_STORAGE_KEY)
    else window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(batch))
  } catch {
    // ignore storage quota errors
  }
}

export function loadAutopilotBatchFromSession(): AutopilotBatchState | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AutopilotBatchState
    if (!Array.isArray(parsed?.queuedItems) || parsed.queuedItems.length === 0) return null
    return parsed
  } catch {
    return null
  }
}

function openPendingLinkedInTabSync(): Window | null {
  if (typeof window === 'undefined') return null
  try {
    const win = window.open('about:blank', '_blank')
    if (win && win.document) {
      win.document.write(
        '<!doctype html><html><head><meta charset="utf-8"><title>Launching LinkedIn Auto-DM…</title></head>' +
          '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a">' +
          '<div style="text-align:center;padding:32px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 10px 30px rgba(15,23,42,0.08)">' +
          '<div style="font-size:20px;font-weight:800;color:#2563eb;margin-bottom:8px">⚡ OutReachAI Auto-DM</div>' +
          '<div style="font-size:14px;color:#475569">Preparing personalized LinkedIn messages &amp; opening first lead…</div>' +
          '</div></body></html>',
      )
      win.document.close()
    }
    return win
  } catch {
    return null
  }
}

function buildDirectLinkedInBootUrl(
  firstItem: QueuedAutopilotItem,
  tokenPayload: { token?: string; email?: string },
): string {
  const cleanBase = (
    firstItem.linkedinUrl || `https://www.linkedin.com/in/${firstItem.profileId}`
  ).split('#')[0]
  const sep = cleanBase.includes('?') ? '&' : '?'
  let url = `${cleanBase}${sep}outreachai_auto=1&aid=${encodeURIComponent(firstItem.actionId)}`

  if (tokenPayload.token && typeof window !== 'undefined') {
    try {
      const bootJson = JSON.stringify({
        t: tokenPayload.token,
        u: window.location.origin,
        e: tokenPayload.email || '',
      })
      url += `#oa_boot=${encodeURIComponent(window.btoa(bootJson))}`
    } catch {
      // non-fatal
    }
  }
  return url
}

/**
 * Triggers Chrome Extension Autopilot via `auth-bridge.js`, AND if `auth-bridge.js`
 * isn't active on this tab yet, launches LinkedIn directly with `#oa_boot` so
 * Extension v1.7 on `linkedin.com` bootstraps & runs the entire batch hands-free!
 */
export async function triggerExtensionAutopilot(
  queuedItems: QueuedAutopilotItem[],
  preOpenedWin?: Window | null,
  opts: { openTab?: boolean } = {},
): Promise<{
  extensionStarted: boolean
  tabLaunchedDirectly: boolean
  error?: string | null
}> {
  if (typeof window === 'undefined' || queuedItems.length === 0) {
    if (preOpenedWin && !preOpenedWin.closed) preOpenedWin.close()
    return { extensionStarted: false, tabLaunchedDirectly: false, error: 'No queued items to send.' }
  }

  // openTab: false hands the batch to the extension only (no tab, no clipboard): used
  // when there is no user click to open a tab from, and the extension's own 2-minute
  // queue check picks the batch up if it isn't listening on this page.
  const openTab = opts.openTab !== false

  // Open blank tab synchronously BEFORE awaiting fetch if caller didn't already open one and bridge isn't confirmed
  const fallbackWin =
    preOpenedWin !== undefined ? preOpenedWin : bridgeReady || !openTab ? null : openPendingLinkedInTabSync()

  // Also copy first lead's personalized message to clipboard as instant backup
  if (openTab) {
    try {
      await navigator.clipboard?.writeText(queuedItems[0].message)
    } catch {
      // ignore clipboard errors
    }
  }

  let tokenPayload: { token?: string; email?: string; plan?: string } = {}
  try {
    const tokRes = await fetch('/api/extension/session-token', { method: 'POST' })
    if (tokRes.ok) {
      tokenPayload = await tokRes.json()
    }
  } catch {
    // non-fatal
  }

  const bridgeAck = await new Promise<{ ok: boolean; error?: string | null }>((resolve) => {
    let settled = false
    const finish = (res: { ok: boolean; error?: string | null }) => {
      if (settled) return
      settled = true
      window.removeEventListener('message', onAck)
      clearTimeout(timer)
      resolve(res)
    }

    function onAck(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'OUTREACHAI_AUTOPILOT_ACK') {
        bridgeReady = true
        finish({ ok: Boolean(event.data.ok), error: event.data.error || null })
      }
    }

    window.addEventListener('message', onAck)
    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Direct tab launch used' })
    }, 700)

    window.postMessage(
      {
        type: 'OUTREACHAI_START_AUTOPILOT',
        token: tokenPayload.token,
        email: tokenPayload.email,
        plan: tokenPayload.plan,
        apiBase: window.location.origin,
        actions: queuedItems,
      },
      window.location.origin,
    )
  })

  if (bridgeAck.ok) {
    if (fallbackWin && !fallbackWin.closed) {
      try {
        fallbackWin.close()
      } catch {
        // ignore
      }
    }
    return { extensionStarted: true, tabLaunchedDirectly: false, error: null }
  }

  if (!openTab) {
    return { extensionStarted: false, tabLaunchedDirectly: false, error: bridgeAck.error ?? null }
  }

  // Direct LinkedIn launch with `#oa_boot` — works even without refreshing outreachai.in!
  const directUrl = buildDirectLinkedInBootUrl(queuedItems[0], tokenPayload)
  if (fallbackWin && !fallbackWin.closed) {
    fallbackWin.location.href = directUrl
  } else {
    window.open(directUrl, '_blank', 'noopener')
  }

  return {
    extensionStarted: false,
    tabLaunchedDirectly: true,
    error: bridgeAck.error ?? null,
  }
}

export function stopExtensionAutopilot(): void {
  if (typeof window === 'undefined') return
  window.postMessage({ type: 'OUTREACHAI_STOP_AUTOPILOT' }, window.location.origin)
}

/**
 * True 1-Click Auto-Send:
 * 1. Opens LinkedIn launcher tab synchronously if extension bridge isn't already active on this tab (0 popup-blocker issues!)
 * 2. Queues personalized LinkedIn DMs + Inbox threads + AI reply auto-responder via `/api/linkedin-actions/bulk`
 * 3. Authenticates Chrome Extension silently & launches hands-free LinkedIn DM delivery immediately!
 */
export async function startOneClickLinkedInAutopilot({
  leadIds,
  messageTemplate = ONE_CLICK_DEFAULT_DM_TEMPLATE,
  actionType = 'chat_message',
  autoReplyAndBook = true,
}: {
  leadIds: string[]
  messageTemplate?: string
  actionType?: 'chat_message' | 'connection_request'
  autoReplyAndBook?: boolean
}): Promise<AutopilotBatchState> {
  const syncWin = bridgeReady ? null : openPendingLinkedInTabSync()

  let data: {
    error?: string
    meetingUrl?: string
    queuedItems?: QueuedAutopilotItem[]
    skippedAlreadyMessaged?: number
  } = {}

  try {
    const res = await fetch('/api/linkedin-actions/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        leadIds,
        actionType,
        messageTemplate,
        autoReplyAndBook,
      }),
    })
    data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (syncWin && !syncWin.closed) syncWin.close()
      throw new Error(data.error || 'Failed to queue LinkedIn messages')
    }
  } catch (err) {
    if (syncWin && !syncWin.closed) syncWin.close()
    throw err
  }

  const queuedItems: QueuedAutopilotItem[] = Array.isArray(data.queuedItems) ? data.queuedItems : []
  if (queuedItems.length === 0) {
    if (syncWin && !syncWin.closed) syncWin.close()
    throw new Error(
      data.skippedAlreadyMessaged
        ? `All ${data.skippedAlreadyMessaged} selected lead${data.skippedAlreadyMessaged === 1 ? ' was' : 's were'} already ${actionType === 'connection_request' ? 'sent a connection request' : 'messaged'} on LinkedIn in the last 30 days.`
        : 'None of the selected leads have a valid LinkedIn profile URL.',
    )
  }

  const handoff = await triggerExtensionAutopilot(queuedItems, syncWin)

  const batch: AutopilotBatchState = {
    queuedItems,
    meetingUrl: data.meetingUrl || `${window.location.origin}/meet`,
    extensionStarted: handoff.extensionStarted,
    tabLaunchedDirectly: handoff.tabLaunchedDirectly,
    extensionError: handoff.error ?? null,
    startedAt: Date.now(),
  }

  saveAutopilotBatchToSession(batch)
  return batch
}
