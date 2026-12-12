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
  extensionError?: string | null
  startedAt: number
}

export const ONE_CLICK_DEFAULT_DM_TEMPLATE =
  "Hi {{firstName}}, noticed what you're building at {{company}}. Would love to connect & share a quick idea — open to a 15-min chat? {{meetingLink}}"

const SESSION_STORAGE_KEY = 'outreachai_active_autopilot_batch_v1'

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

/**
 * Fetches a fresh 30-day Extension JWT for the signed-in user (also auto-creates a
 * default LinkedInAccount row if needed) and dispatches `OUTREACHAI_START_AUTOPILOT`
 * to `extension/auth-bridge.js` on the current page.
 */
export async function triggerExtensionAutopilot(
  queuedItems: QueuedAutopilotItem[],
): Promise<{ extensionStarted: boolean; error?: string | null }> {
  if (typeof window === 'undefined' || queuedItems.length === 0) {
    return { extensionStarted: false, error: 'No queued items to send.' }
  }

  let tokenPayload: { token?: string; email?: string; plan?: string } = {}
  try {
    const tokRes = await fetch('/api/extension/session-token', { method: 'POST' })
    if (tokRes.ok) {
      tokenPayload = await tokRes.json()
    }
  } catch {
    // non-fatal; extension may already have dashToken
  }

  return new Promise((resolve) => {
    let settled = false
    const finish = (result: { extensionStarted: boolean; error?: string | null }) => {
      if (settled) return
      settled = true
      window.removeEventListener('message', onAck)
      clearTimeout(timer)
      resolve(result)
    }

    function onAck(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return
      if (event.data?.type === 'OUTREACHAI_AUTOPILOT_ACK') {
        finish({
          extensionStarted: Boolean(event.data.ok),
          error: event.data.error || null,
        })
      }
    }

    window.addEventListener('message', onAck)
    const timer = setTimeout(() => {
      finish({
        extensionStarted: false,
        error: 'Extension bridge not detected on this tab yet.',
      })
    }, 1400)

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
}

export function stopExtensionAutopilot(): void {
  if (typeof window === 'undefined') return
  window.postMessage({ type: 'OUTREACHAI_STOP_AUTOPILOT' }, window.location.origin)
}

/**
 * True 1-Click Auto-Send:
 * 1. Queues personalized LinkedIn DMs + Inbox threads + AI reply auto-responder via `/api/linkedin-actions/bulk`
 * 2. Authenticates Chrome Extension silently & launches hands-free LinkedIn DM delivery immediately!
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
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data.error || 'Failed to queue LinkedIn messages')
  }

  const queuedItems: QueuedAutopilotItem[] = Array.isArray(data.queuedItems) ? data.queuedItems : []
  if (queuedItems.length === 0) {
    throw new Error('None of the selected leads have a valid LinkedIn profile URL.')
  }

  const handoff = await triggerExtensionAutopilot(queuedItems)

  const batch: AutopilotBatchState = {
    queuedItems,
    meetingUrl: data.meetingUrl || `${window.location.origin}/meet`,
    extensionStarted: handoff.extensionStarted,
    extensionError: handoff.error ?? null,
    startedAt: Date.now(),
  }

  saveAutopilotBatchToSession(batch)
  return batch
}
