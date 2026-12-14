// lib/workflowCatalog.ts
// Static catalogue of available triggers, actions, and shared workflow + SSRF validators.

export interface ActionConfigField {
  name: string
  type: 'text' | 'select' | 'number' | 'url' | 'stage_picker'
  label: string
  required: boolean
  options?: string[]
}

export interface TriggerDef {
  id?: string
  key: string
  label: string
  description: string
  payloadFields: string[]
}

export interface ActionDef {
  key: string
  label: string
  description: string
  configFields: ActionConfigField[]
}

export const TRIGGERS: TriggerDef[] = [
  { key: 'lead.replied',               label: 'Lead replied to email',               description: 'Fires when a lead replies to a sequence email',                                   payloadFields: ['leadId','campaignId'] },
  { key: 'lead.email_opened',          label: 'Lead opened an email',                description: 'Fires when a lead opens a tracked email',                                         payloadFields: ['leadId','campaignId','openCount'] },
  { key: 'lead.email_clicked',         label: 'Lead clicked a link',                 description: 'Fires when a lead clicks a tracked link',                                         payloadFields: ['leadId','campaignId','url'] },
  { key: 'conversation.reply_received', label: 'New inbound message',                description: 'Fires when a reply is received in any channel',                                   payloadFields: ['conversationId','channel','leadId'] },
  { key: 'call.logged', id: 'call.logged', label: 'Call logged',                     description: 'Fires when an inbound or outbound call is logged',                                payloadFields: ['callId','leadId','contactId','outcome','durationSec'] },
  { key: 'deal.created',               label: 'Deal created',                        description: 'Fires when a new deal is added to the pipeline',                                  payloadFields: ['dealId','pipelineId','stageId'] },
  { key: 'deal.stage_changed',         label: 'Deal stage changed',                  description: 'Fires when a deal moves to a new stage',                                          payloadFields: ['dealId','fromStageId','toStageId'] },
  { key: 'deal.won',                   label: 'Deal marked Won',                     description: 'Fires when a deal is marked as won',                                              payloadFields: ['dealId','value'] },
  { key: 'deal.lost',                  label: 'Deal marked Lost',                    description: 'Fires when a deal is marked as lost',                                             payloadFields: ['dealId','lostReason'] },
  { key: 'deal.close_date_passed',     label: 'Deal close date passed',              description: 'Daily check: deal not closed past its close date',                                payloadFields: ['dealId'] },
  { key: 'booking.confirmed',          label: 'Meeting booked',                      description: 'Fires when a prospect books a meeting',                                           payloadFields: ['bookingId','guestEmail','startAt'] },
  { key: 'booking.whatsapp_confirmed', id: 'booking.whatsapp_confirmed', label: 'Meeting confirmed via WhatsApp',      description: 'Fires when a guest replies CONFIRM to a WhatsApp meeting reminder',               payloadFields: ['bookingId','guestEmail','guestPhone','startAt'] },
  { key: 'whatsapp.reply_received',    id: 'whatsapp.reply_received',    label: 'WhatsApp reply received',             description: 'Fires when an inbound WhatsApp message arrives',                                  payloadFields: ['phone','body','channel','leadId','conversationId'] },
  { key: 'whatsapp.opt_out',           id: 'whatsapp.opt_out',           label: 'WhatsApp STOP opt-out',               description: 'Fires when a recipient replies STOP or UNSUBSCRIBE on WhatsApp',                  payloadFields: ['phone','leadId','body'] },
  { key: 'whatsapp.message_read',      id: 'whatsapp.message_read',      label: 'WhatsApp message read (blue ticks)',  description: 'Fires when a recipient reads an outbound WhatsApp message (ack >= 3)',            payloadFields: ['messageId','chatId','phone'] },
  { key: 'task.completed',             label: 'Task completed',                      description: 'Fires when a task is marked done',                                                payloadFields: ['taskId','leadId'] },
  { key: 'task.overdue',               label: 'Task overdue',                        description: 'Daily check: task past its due date',                                             payloadFields: ['taskId','leadId'] },
  { key: 'signal.fired',               label: 'Signal agent fired',                  description: 'Fires when a watchlist detects a buying signal',                                  payloadFields: ['signalId','watchlistId','leadId'] },
]

export const ACTIONS: ActionDef[] = [
  { key: 'lead.add_tag',           label: 'Add tag to lead',               description: 'Adds a tag to the lead',                                                                                  configFields: [{ name: 'tag', type: 'text', label: 'Tag', required: true }] },
  { key: 'lead.remove_tag',        label: 'Remove tag from lead',          description: 'Removes a tag from the lead',                                                                             configFields: [{ name: 'tag', type: 'text', label: 'Tag', required: true }] },
  { key: 'lead.update_status',     label: 'Update lead status',            description: 'Sets the lead status',                                                                                    configFields: [{ name: 'status', type: 'select', label: 'Status', options: ['pending','in_progress','replied','completed'], required: true }] },
  { key: 'email.send_draft',       label: 'Queue follow-up email draft',   description: 'Creates an outreach queue email draft for the lead',                                                      configFields: [{ name: 'subject', type: 'text', label: 'Email subject', required: true }, { name: 'body', type: 'text', label: 'Email body (supports {{firstName}}, {{company}})', required: true }] },
  { key: 'campaign.enroll_lead',   label: 'Enroll lead in campaign',       description: 'Enrolls the lead into a sequence campaign',                                                               configFields: [{ name: 'campaignId', type: 'text', label: 'Campaign ID', required: true }] },
  { key: 'deal.create',            label: 'Create deal in pipeline',       description: 'Creates a new deal in your pipeline',                                                                     configFields: [{ name: 'stageId', type: 'stage_picker', label: 'Stage', required: false }, { name: 'title', type: 'text', label: 'Deal title (optional)', required: false }] },
  { key: 'deal.change_stage',      label: 'Move deal to stage',            description: 'Changes the deal to a different stage',                                                                   configFields: [{ name: 'stageId', type: 'stage_picker', label: 'Stage', required: true }] },
  { key: 'deal.mark_won',          label: 'Mark deal as Won',              description: 'Marks the deal as Won',                                                                                   configFields: [] },
  { key: 'deal.mark_lost',         label: 'Mark deal as Lost',             description: 'Marks the deal as Lost',                                                                                  configFields: [{ name: 'reason', type: 'text', label: 'Lost reason (optional)', required: false }] },
  { key: 'task.create',            label: 'Create a task',                 description: 'Creates a follow-up task',                                                                                configFields: [{ name: 'title', type: 'text', label: 'Task title', required: true }, { name: 'type', type: 'select', label: 'Type', options: ['call','email','linkedin','whatsapp','custom'], required: false }, { name: 'dueDaysFromNow', type: 'number', label: 'Due in (days)', required: false }] },
  { key: 'whatsapp.send_message',  label: 'Send WhatsApp message',         description: 'Sends a personalized WhatsApp message (or creates a 1-click wa.me task if QR disconnected)',              configFields: [{ name: 'message', type: 'text', label: 'WhatsApp message (supports {{firstName}}, {{company}})', required: true }, { name: 'phone', type: 'text', label: 'Override phone (optional — defaults to lead phone)', required: false }] },
  { key: 'whatsapp.add_label',     label: 'Add WhatsApp chat label',       description: 'Tags the prospect WhatsApp thread with a label',                                                          configFields: [{ name: 'label', type: 'text', label: 'WhatsApp label name', required: true }] },
  { key: 'whatsapp.create_ticket', label: 'Create WhatsApp ticket',        description: 'Opens a WhatsApp escalation ticket in WhatsApp Hub',                                                      configFields: [{ name: 'subject', type: 'text', label: 'Ticket subject', required: true }, { name: 'priority', type: 'select', label: 'Priority', options: ['low','medium','high','urgent'], required: false }] },
  { key: 'conversation.add_label', label: 'Label the conversation',        description: 'Adds a label to the inbox conversation',                                                                  configFields: [{ name: 'label', type: 'text', label: 'Label key', required: true }] },
  { key: 'conversation.mark_done', label: 'Archive conversation',          description: 'Marks the conversation as done',                                                                          configFields: [] },
  { key: 'notify.webhook',         label: 'Send webhook',                  description: 'POST to a URL (Slack, Zapier, etc.)',                                                                     configFields: [{ name: 'url', type: 'url', label: 'Webhook URL', required: true }] },
]

export function validateWebhookUrl(rawUrl: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, error: 'Webhook URL is required' }
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return { ok: false, error: 'Webhook URL must be a valid http:// or https:// URL' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Webhook URL must start with https:// or http://' }
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host === '0:0:0:0:0:0:0:1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    return { ok: false, error: 'Webhook URL cannot target localhost or internal hosts' }
  }

  // IPv6 loopback / link-local / unique-local / IPv4-mapped private
  if (
    /^fe80:/i.test(host) ||
    /^fc00:/i.test(host) ||
    /^fd[0-9a-f]{2}:/i.test(host) ||
    /^::ffff:(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host)
  ) {
    return { ok: false, error: 'Webhook URL cannot target private or link-local IPv6 addresses' }
  }

  // IPv4 private / loopback / link-local / metadata / CGNAT
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number)
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return { ok: false, error: 'Webhook URL has an invalid IPv4 address' }
    }
    const [a, b] = octets
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, error: 'Webhook URL cannot target private, loopback, or metadata IP ranges' }
    }
  }

  return { ok: true, url: parsed.toString() }
}

export function validateTriggerKey(rawTrigger: unknown): { ok: true; triggerKey: string } | { ok: false; error: string } {
  const key = typeof rawTrigger === 'string' ? rawTrigger.trim() : ''
  if (!key) return { ok: false, error: 'triggerKey is required' }
  const found = TRIGGERS.find((t) => t.key === key || t.id === key)
  if (!found) return { ok: false, error: `Invalid trigger: "${key}"` }
  return { ok: true, triggerKey: found.key }
}

export function validateWorkflowActions(
  rawActions: unknown,
): { ok: true; actions: Array<{ key: string; config: Record<string, unknown> }> } | { ok: false; error: string } {
  if (!Array.isArray(rawActions) || rawActions.length === 0) {
    return { ok: false, error: 'At least one action is required' }
  }

  const normalized: Array<{ key: string; config: Record<string, unknown> }> = []
  for (let i = 0; i < rawActions.length; i++) {
    const item = rawActions[i]
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Action #${i + 1} must be an object` }
    }
    const obj = item as Record<string, unknown>
    const actionKey = String(obj.key ?? obj.type ?? '').trim()
    if (!actionKey) {
      return { ok: false, error: `Action #${i + 1} is missing an action key` }
    }
    const def = ACTIONS.find((a) => a.key === actionKey)
    if (!def) {
      return { ok: false, error: `Unknown action type: "${actionKey}"` }
    }

    const cfg = (obj.config && typeof obj.config === 'object' && !Array.isArray(obj.config))
      ? { ...(obj.config as Record<string, unknown>) }
      : {}

    for (const field of def.configFields) {
      const val = cfg[field.name]
      const strVal = val === undefined || val === null ? '' : String(val).trim()
      if (field.required && strVal === '') {
        return { ok: false, error: `Action "${def.label}" requires "${field.label}"` }
      }
      if (field.type === 'select' && field.options && strVal !== '' && !field.options.includes(strVal)) {
        return { ok: false, error: `Action "${def.label}" has invalid value "${strVal}" for "${field.label}"` }
      }
      if (field.type === 'url' && strVal !== '') {
        const urlCheck = validateWebhookUrl(strVal)
        if (!urlCheck.ok) return urlCheck
        cfg[field.name] = urlCheck.url
      }
    }

    if (actionKey === 'notify.webhook') {
      const urlCheck = validateWebhookUrl(cfg.url)
      if (!urlCheck.ok) return urlCheck
      cfg.url = urlCheck.url
    }

    normalized.push({ key: def.key, config: cfg })
  }

  return { ok: true, actions: normalized }
}
