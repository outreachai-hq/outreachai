// lib/workflowEngine.ts
//
// runWorkflowsForEvent — called fire-and-forget from trigger sites.
// Finds all active workflows matching the triggerKey for the user,
// hydrates Lead / Deal / Call / Conversation entities (strictly scoped by userId),
// evaluates conditions, executes actions with ownership checks & SSRF protection,
// and logs WorkflowRun.

import { prisma } from './prisma'
import { validateWebhookUrl } from './workflowCatalog'

interface Condition {
  field: string
  operator: string // 'eq' | 'not_eq' | 'gt' | 'lt' | 'gte' | 'lte' | 'contains' | 'not_contains' | 'is_empty' | 'not_empty'
  value: string | number
}

interface WorkflowAction {
  key?: string
  type?: string
  config: Record<string, unknown>
}

async function hydrateEventPayload(
  userId: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const hydrated: Record<string, unknown> = { ...payload }

  const leadId = typeof payload.leadId === 'string' && payload.leadId.trim() ? payload.leadId.trim() : null
  const dealId = typeof payload.dealId === 'string' && payload.dealId.trim() ? payload.dealId.trim() : null
  const callId = typeof payload.callId === 'string' && payload.callId.trim() ? payload.callId.trim() : null
  const convId = typeof payload.conversationId === 'string' && payload.conversationId.trim() ? payload.conversationId.trim() : null

  const rawPhone =
    (typeof payload.phone === 'string' && payload.phone.trim()) ||
    (typeof payload.guestPhone === 'string' && payload.guestPhone.trim()) ||
    ''
  const phoneDigits = rawPhone.replace(/\D/g, '')
  const phoneTail10 = phoneDigits.length >= 7 ? phoneDigits.slice(-10) : null

  const leadSelect = {
    id: true,
    firstName: true,
    lastName: true,
    email: true,
    company: true,
    phone: true,
    status: true,
    score: true,
    openCount: true,
    clickCount: true,
    tags: true,
  } as const

  const convSelect = {
    id: true,
    channel: true,
    status: true,
    leadId: true,
    contactId: true,
  } as const

  const [lead, deal, call, conversation] = await Promise.all([
    leadId && prisma.lead?.findFirst
      ? Promise.resolve(
          prisma.lead.findFirst({
            where: { id: leadId, leadList: { userId } },
            select: leadSelect,
          }),
        ).catch(() => null)
      : phoneTail10 && prisma.lead?.findFirst
        ? Promise.resolve(
            prisma.lead.findFirst({
              where: {
                leadList: { userId },
                phone: { contains: phoneTail10 },
              },
              select: leadSelect,
            }),
          ).catch(() => null)
        : Promise.resolve(null),
    dealId && prisma.deal?.findFirst
      ? Promise.resolve(
          prisma.deal.findFirst({
            where: { id: dealId, userId },
            select: {
              id: true,
              title: true,
              value: true,
              status: true,
              stageId: true,
              pipelineId: true,
              contactId: true,
            },
          }),
        ).catch(() => null)
      : Promise.resolve(null),
    callId && prisma.call?.findFirst
      ? Promise.resolve(
          prisma.call.findFirst({
            where: { id: callId, userId },
            select: {
              id: true,
              outcome: true,
              durationSec: true,
              direction: true,
              status: true,
              leadId: true,
              contactId: true,
            },
          }),
        ).catch(() => null)
      : Promise.resolve(null),
    convId && prisma.conversation?.findFirst
      ? Promise.resolve(
          prisma.conversation.findFirst({
            where: { id: convId, userId },
            select: convSelect,
          }),
        ).catch(() => null)
      : phoneTail10 && prisma.conversation?.findFirst
        ? Promise.resolve(
            prisma.conversation.findFirst({
              where: {
                userId,
                smsPhone: { contains: phoneTail10 },
              },
              orderBy: { lastMessageAt: 'desc' },
              select: convSelect,
            }),
          ).catch(() => null)
        : Promise.resolve(null),
  ])

  if (lead) {
    hydrated.lead = lead
    if (!hydrated.leadId) hydrated.leadId = lead.id
    if (hydrated.score === undefined) hydrated.score = lead.score
    if (hydrated.status === undefined) hydrated.status = lead.status
    if (hydrated.email === undefined) hydrated.email = lead.email
    if (hydrated.company === undefined) hydrated.company = lead.company
    if (hydrated.openCount === undefined) hydrated.openCount = lead.openCount
    if (hydrated.clickCount === undefined) hydrated.clickCount = lead.clickCount
    if (hydrated.phone === undefined && lead.phone) hydrated.phone = lead.phone
  }

  if (call) {
    hydrated.call = call
    if (hydrated.outcome === undefined) hydrated.outcome = call.outcome
    if (hydrated.durationSec === undefined) hydrated.durationSec = call.durationSec ?? 0
    if (hydrated.leadId === undefined && call.leadId) hydrated.leadId = call.leadId
    if (hydrated.contactId === undefined && call.contactId) hydrated.contactId = call.contactId
  }

  if (conversation) {
    hydrated.conversation = conversation
    if (!hydrated.conversationId) hydrated.conversationId = conversation.id
    if (hydrated.channel === undefined) hydrated.channel = conversation.channel
    if (hydrated.leadId === undefined && conversation.leadId) hydrated.leadId = conversation.leadId
    if (hydrated.contactId === undefined && conversation.contactId) hydrated.contactId = conversation.contactId
  }

  // Resolve contactId / dealId by phone-matched lead when missing so deal.* actions work on WhatsApp triggers
  if (!hydrated.contactId && lead?.email && prisma.contact?.findFirst) {
    const matchedContact = await Promise.resolve(
      prisma.contact.findFirst({
        where: { userId, email: { equals: lead.email, mode: 'insensitive' } },
        select: { id: true },
      }),
    ).catch(() => null)
    if (matchedContact?.id) {
      hydrated.contactId = matchedContact.id
    }
  }

  let resolvedDeal = deal
  if (!resolvedDeal && hydrated.leadId && prisma.deal?.findFirst) {
    const runWithDeal = prisma.agentRun?.findFirst
      ? await Promise.resolve(
          prisma.agentRun.findFirst({
            where: {
              leadId: String(hydrated.leadId),
              dealId: { not: null },
              agent: { userId },
            },
            orderBy: { createdAt: 'desc' },
            select: { dealId: true },
          }),
        ).catch(() => null)
      : null

    if (runWithDeal?.dealId) {
      resolvedDeal = await Promise.resolve(
        prisma.deal.findFirst({
          where: { id: runWithDeal.dealId, userId },
          select: {
            id: true,
            title: true,
            value: true,
            status: true,
            stageId: true,
            pipelineId: true,
            contactId: true,
          },
        }),
      ).catch(() => null)
    } else if (hydrated.contactId) {
      resolvedDeal = await Promise.resolve(
        prisma.deal.findFirst({
          where: { userId, contactId: String(hydrated.contactId), status: 'open' },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            title: true,
            value: true,
            status: true,
            stageId: true,
            pipelineId: true,
            contactId: true,
          },
        }),
      ).catch(() => null)
    }
  }

  if (resolvedDeal) {
    hydrated.deal = resolvedDeal
    if (!hydrated.dealId) hydrated.dealId = resolvedDeal.id
    if (hydrated.value === undefined) hydrated.value = resolvedDeal.value ?? 0
    if (hydrated.contactId === undefined && resolvedDeal.contactId) hydrated.contactId = resolvedDeal.contactId
  }

  return hydrated
}

export async function runWorkflowsForEvent(
  triggerKey: string,
  userId: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!prisma.workflow?.findMany) return
  const workflows = await prisma.workflow.findMany({
    where: { triggerKey, userId, active: true },
  })
  if (!Array.isArray(workflows) || workflows.length === 0) return

  const hydratedPayload = await hydrateEventPayload(userId, payload)

  for (const wf of workflows) {
    try {
      const conditions = (Array.isArray(wf.conditions) ? wf.conditions : []) as unknown as Condition[]
      const actions = (Array.isArray(wf.actions) ? wf.actions : []) as unknown as WorkflowAction[]

      // Evaluate conditions — all must pass (AND logic)
      const pass = conditions.every((c) => evaluateCondition(c, hydratedPayload))
      if (!pass) {
        await logRun(wf.id, userId, payload, 'skipped', 0, undefined, getEntityInfo(hydratedPayload))
        continue
      }

      // Execute actions sequentially
      let actionsRun = 0
      for (const action of actions) {
        await executeAction(action, userId, hydratedPayload)
        actionsRun++
      }

      await logRun(wf.id, userId, payload, 'success', actionsRun, undefined, getEntityInfo(hydratedPayload))
      await prisma.workflow.update({
        where: { id: wf.id },
        data: { runCount: { increment: 1 }, lastRunAt: new Date() },
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      await logRun(wf.id, userId, payload, 'error', 0, msg, getEntityInfo(hydratedPayload))
    }
  }
}

function resolveFieldValue(field: string, payload: Record<string, unknown>): unknown {
  if (Object.prototype.hasOwnProperty.call(payload, field)) {
    return payload[field]
  }
  const parts = field.split('.')
  if (parts.length >= 2) {
    const [ns, prop] = parts
    const nested = payload[ns]
    if (nested && typeof nested === 'object' && prop in (nested as Record<string, unknown>)) {
      return (nested as Record<string, unknown>)[prop]
    }
  }
  const lastKey = parts[parts.length - 1]
  return payload[lastKey]
}

function evaluateCondition(c: Condition, payload: Record<string, unknown>): boolean {
  const raw = resolveFieldValue(c.field, payload)
  const val = typeof raw === 'string' ? raw : typeof raw === 'number' ? raw : String(raw ?? '')
  const cval = c.value

  switch (c.operator) {
    case 'eq':           return String(val) === String(cval)
    case 'not_eq':       return String(val) !== String(cval)
    case 'gt':           return Number(val) > Number(cval)
    case 'lt':           return Number(val) < Number(cval)
    case 'gte':          return Number(val) >= Number(cval)
    case 'lte':          return Number(val) <= Number(cval)
    case 'contains':     return String(val).toLowerCase().includes(String(cval).toLowerCase())
    case 'not_contains': return !String(val).toLowerCase().includes(String(cval).toLowerCase())
    case 'is_empty':     return raw === null || raw === undefined || String(val).trim() === ''
    case 'not_empty':    return raw !== null && raw !== undefined && String(val).trim() !== ''
    default:             return true
  }
}

async function executeAction(
  action: WorkflowAction,
  userId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const actionKey = String(action.key ?? action.type ?? '')
  const cfg = action.config ?? {}
  const leadId = payload.leadId as string | undefined
  const dealId = payload.dealId as string | undefined
  const conversationId = payload.conversationId as string | undefined

  switch (actionKey) {
    // ── Lead actions (scoped via leadList: { userId }) ──────────────────────
    case 'lead.add_tag': {
      if (!leadId) return
      const lead = await prisma.lead.findFirst({
        where: { id: leadId, leadList: { userId } },
        select: { id: true, tags: true },
      })
      if (!lead) return
      const tag = String(cfg.tag ?? '').trim()
      if (tag && !lead.tags.includes(tag)) {
        await prisma.lead.update({ where: { id: lead.id }, data: { tags: { push: tag } } })
      }
      break
    }
    case 'lead.remove_tag': {
      if (!leadId) return
      const lead = await prisma.lead.findFirst({
        where: { id: leadId, leadList: { userId } },
        select: { id: true, tags: true },
      })
      if (!lead) return
      await prisma.lead.update({
        where: { id: lead.id },
        data: { tags: lead.tags.filter((t) => t !== String(cfg.tag ?? '').trim()) },
      })
      break
    }
    case 'lead.update_status': {
      if (!leadId) return
      const lead = await prisma.lead.findFirst({
        where: { id: leadId, leadList: { userId } },
        select: { id: true },
      })
      if (!lead) return
      await prisma.lead.update({
        where: { id: lead.id },
        data: { status: String(cfg.status ?? 'pending') },
      })
      break
    }

    // ── Email / Campaign actions (scoped via userId) ────────────────────────
    case 'email.send_draft': {
      if (!leadId) return
      const lead = await prisma.lead.findFirst({
        where: { id: leadId, leadList: { userId } },
        select: { id: true, firstName: true, lastName: true, company: true },
      })
      if (!lead) return
      const renderVars = (tmpl: string) =>
        tmpl
          .replace(/\{\{\s*firstName\s*\}\}/gi, lead.firstName || 'there')
          .replace(/\{\{\s*lastName\s*\}\}/gi, lead.lastName || '')
          .replace(/\{\{\s*company\s*\}\}/gi, lead.company || 'your team')
      const subject = renderVars(String(cfg.subject ?? '').trim())
      const body = renderVars(String(cfg.body ?? '').trim())
      if (!subject || !body) return
      await prisma.draftMessage.create({
        data: {
          userId,
          channel: 'email',
          leadId: lead.id,
          subject,
          body,
          status: 'pending',
          createdByAi: false,
          source: 'manual_draft',
        },
      })
      break
    }
    case 'campaign.enroll_lead': {
      const campaignId = String(cfg.campaignId ?? '').trim()
      if (!leadId || !campaignId) return
      const [lead, campaign] = await Promise.all([
        prisma.lead.findFirst({ where: { id: leadId, leadList: { userId } }, select: { id: true } }),
        prisma.campaign.findFirst({ where: { id: campaignId, userId }, select: { id: true } }),
      ])
      if (!lead || !campaign) return
      await prisma.campaignLead.upsert({
        where: { campaignId_leadId: { campaignId: campaign.id, leadId: lead.id } },
        update: {},
        create: {
          campaignId: campaign.id,
          leadId: lead.id,
          status: 'pending',
          nextActionAt: new Date(),
        },
      })
      break
    }

    // ── Deal actions (scoped via userId) ────────────────────────────────────
    case 'deal.create': {
      let pipeline = await prisma.pipeline.findFirst({ where: { userId, isDefault: true } })
      if (!pipeline) pipeline = await prisma.pipeline.findFirst({ where: { userId } })
      if (!pipeline) return

      const stageId = cfg.stageId as string | undefined
      const stage = stageId
        ? await prisma.pipelineStage.findFirst({ where: { id: stageId, pipeline: { userId } } })
        : await prisma.pipelineStage.findFirst({ where: { pipelineId: pipeline.id }, orderBy: { position: 'asc' } })
      if (!stage) return

      let title = typeof cfg.title === 'string' && cfg.title.trim() ? cfg.title.trim() : undefined
      if (!title && leadId) {
        const lead = await prisma.lead.findFirst({
          where: { id: leadId, leadList: { userId } },
          select: { firstName: true, lastName: true, company: true },
        })
        title = lead ? `${lead.firstName} ${lead.lastName ?? ''}`.trim() + (lead.company ? ` — ${lead.company}` : '') : 'New Deal'
      }

      await prisma.deal.create({
        data: {
          userId,
          pipelineId: stage.pipelineId,
          stageId: stage.id,
          title: title ?? 'New Deal',
          contactId: (payload.contactId as string) ?? null,
          status: 'open',
        },
      })
      break
    }
    case 'deal.change_stage': {
      if (!dealId || !cfg.stageId) return
      const [deal, stage] = await Promise.all([
        prisma.deal.findFirst({ where: { id: dealId, userId }, select: { id: true } }),
        prisma.pipelineStage.findFirst({
          where: { id: String(cfg.stageId), pipeline: { userId } },
          select: { id: true, pipelineId: true },
        }),
      ])
      if (!deal || !stage) return
      await prisma.deal.update({
        where: { id: deal.id },
        data: { stageId: stage.id, pipelineId: stage.pipelineId, updatedAt: new Date() },
      })
      break
    }
    case 'deal.mark_won': {
      if (!dealId) return
      const deal = await prisma.deal.findFirst({ where: { id: dealId, userId }, select: { id: true } })
      if (!deal) return
      await prisma.deal.update({ where: { id: deal.id }, data: { status: 'won', wonAt: new Date() } })
      break
    }
    case 'deal.mark_lost': {
      if (!dealId) return
      const deal = await prisma.deal.findFirst({ where: { id: dealId, userId }, select: { id: true } })
      if (!deal) return
      await prisma.deal.update({
        where: { id: deal.id },
        data: { status: 'lost', lostAt: new Date(), lostReason: (cfg.reason as string) ?? null },
      })
      break
    }

    // ── Task action ─────────────────────────────────────────────────────────
    case 'task.create': {
      const daysFromNow = Number(cfg.dueDaysFromNow ?? 1)
      const dueAt = new Date(Date.now() + (Number.isFinite(daysFromNow) ? daysFromNow : 1) * 86_400_000)
      await prisma.task.create({
        data: {
          userId,
          leadId: leadId ?? null,
          type: String(cfg.type ?? 'custom'),
          title: String(cfg.title ?? 'Follow up'),
          dueAt,
        },
      })
      break
    }

    // ── Conversation / Inbox actions (scoped via userId) ─────────────────────
    case 'inbox.add_label':
    case 'conversation.add_label': {
      if (!conversationId || !cfg.label) return
      const conv = await prisma.conversation.findFirst({ where: { id: conversationId, userId }, select: { id: true, labels: true } })
      if (!conv) return
      const label = String(cfg.label)
      if (!conv.labels.includes(label)) {
        await prisma.conversation.update({ where: { id: conv.id }, data: { labels: { push: label } } })
      }
      break
    }
    case 'inbox.mark_done':
    case 'conversation.mark_done': {
      if (!conversationId) return
      await prisma.conversation.updateMany({
        where: { id: conversationId, userId },
        data: { status: 'done' },
      })
      break
    }

    // ── WhatsApp native actions ─────────────────────────────────────────────
    case 'whatsapp.send_message': {
      const rawTemplate = String(cfg.message ?? '').trim()
      if (!rawTemplate) return

      const lead = leadId
        ? await prisma.lead.findFirst({
            where: { id: leadId, leadList: { userId } },
            select: { firstName: true, lastName: true, company: true, phone: true },
          })
        : null

      const targetPhone =
        (typeof cfg.phone === 'string' && cfg.phone.trim()) ||
        (typeof payload.phone === 'string' && payload.phone.trim()) ||
        (typeof payload.guestPhone === 'string' && payload.guestPhone.trim()) ||
        lead?.phone ||
        ''

      const rendered = rawTemplate
        .replace(/\{\{\s*firstName\s*\}\}/gi, lead?.firstName || 'there')
        .replace(/\{\{\s*lastName\s*\}\}/gi, lead?.lastName || '')
        .replace(/\{\{\s*company\s*\}\}/gi, lead?.company || 'your team')

      const { normalizeWhatsAppDigits, buildWaMeUrl, sendWhatsAppSmart } = await import('@/lib/whatsapp/sendHelper')
      const digits = normalizeWhatsAppDigits(targetPhone)
      if (!digits) return

      const optedOut = await Promise.resolve(
        prisma.wa_opt_out?.findFirst?.({
          where: { userId, phone: digits },
          select: { id: true },
        }),
      ).catch(() => null)
      if (optedOut) return

      const sent = await sendWhatsAppSmart({
        userId,
        toPhone: digits,
        message: rendered,
      }).catch(() => null)

      if (!sent?.ok) {
        const waUrl = sent?.waMeUrl ?? buildWaMeUrl(digits, rendered)
        await prisma.task.create({
          data: {
            userId,
            leadId: leadId ?? null,
            type: 'whatsapp',
            title: `1-Click WhatsApp follow-up · ${lead?.firstName ?? `+${digits}`}`,
            notes: `${rendered}\n\nOpen in WhatsApp: ${waUrl}`,
            dueAt: new Date(),
          },
        })
      }
      break
    }

    case 'whatsapp.add_label': {
      const labelName = String(cfg.label ?? '').trim()
      if (!labelName) return
      const { ensureUserWaOrg, whatsappService } = await import('@/lib/whatsapp')
      const org = await ensureUserWaOrg(userId)
      const existingLabels = await whatsappService.listLabels(org.id)
      const label =
        existingLabels.find((l) => l.name.toLowerCase() === labelName.toLowerCase()) ??
        (await whatsappService.createLabel(org.id, labelName))

      const rawPhone =
        (typeof payload.phone === 'string' && payload.phone) ||
        (typeof payload.guestPhone === 'string' && payload.guestPhone) ||
        (leadId
          ? (await prisma.lead.findFirst({ where: { id: leadId, leadList: { userId } }, select: { phone: true } }))?.phone
          : null)
      if (rawPhone) {
        const digits = rawPhone.replace(/\D/g, '')
        if (digits.length >= 7) {
          await whatsappService.addChatLabel(`${digits}@s.whatsapp.net`, label.id, org.id)
        }
      }
      break
    }

    case 'whatsapp.create_ticket': {
      const subject = String(cfg.subject ?? '').trim()
      if (!subject) return
      const { ensureUserWaOrg, whatsappService } = await import('@/lib/whatsapp')
      const org = await ensureUserWaOrg(userId)
      const rawPhone =
        (typeof payload.phone === 'string' && payload.phone) ||
        (typeof payload.guestPhone === 'string' && payload.guestPhone) ||
        null
      const chatId = rawPhone ? `${rawPhone.replace(/\D/g, '')}@s.whatsapp.net` : undefined
      await whatsappService.createTicket(org.id, {
        subject,
        chatId,
        priority: typeof cfg.priority === 'string' ? cfg.priority : 'medium',
      })
      break
    }

    // ── Notify actions (SSRF-validated + HTTP status checked) ────────────────
    case 'notify.webhook': {
      const check = validateWebhookUrl(cfg.url)
      if (!check.ok) {
        throw new Error(check.error)
      }
      const res = await fetch(check.url, {
        method: String(cfg.method ?? 'POST'),
        headers: { 'Content-Type': 'application/json', ...((cfg.headers as Record<string, string>) ?? {}) },
        body: JSON.stringify({ trigger: payload, workflowAction: actionKey }),
        redirect: 'error',
      })
      if (!res.ok) {
        throw new Error(`Webhook responded with HTTP ${res.status}`)
      }
      break
    }

    default:
      break
  }
}

function getEntityInfo(payload: Record<string, unknown>): { entityId?: string; entityType?: string } {
  if (payload.leadId)         return { entityId: String(payload.leadId),         entityType: 'lead' }
  if (payload.dealId)         return { entityId: String(payload.dealId),         entityType: 'deal' }
  if (payload.callId)         return { entityId: String(payload.callId),         entityType: 'call' }
  if (payload.conversationId) return { entityId: String(payload.conversationId), entityType: 'conversation' }
  if (payload.bookingId)      return { entityId: String(payload.bookingId),      entityType: 'booking' }
  return {}
}

async function logRun(
  workflowId: string,
  userId: string,
  payload: Record<string, unknown>,
  result: string,
  actionsRun: number,
  error?: string,
  entityInfo?: { entityId?: string; entityType?: string }
) {
  await prisma.workflowRun.create({
    data: {
      workflowId,
      userId,
      entityId: entityInfo?.entityId ?? null,
      entityType: entityInfo?.entityType ?? null,
      result,
      error: error ?? null,
      actionsRun,
      payload: payload as object,
    },
  }).catch(() => {})
}
