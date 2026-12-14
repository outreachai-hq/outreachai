// Plan 8 — shared send logic for the Outreach Queue.
//
// internalApproveAndSend(draft, userId) is the single place an email or
// LinkedIn draft turns into a real send. The route handler at
// /api/drafts/[id]/approve-send wraps a tiny ownership check around this,
// and the future /api/cron/send-scheduled-drafts cron loops over due
// drafts and calls this for each.

import type { DraftMessage } from '@prisma/client'
import { prisma } from './prisma'
import { pickSenderForCampaign } from './senderRotation'
import { Activity } from './activity'
import { sendViaAccount, buildAgentMessageId } from './email/transport'
import { addWorkingDays } from './booked/machine'
import { createUnsubscribeToken } from './booked/tokens'

type ApproveOptions = {
  draft:  DraftMessage
  userId: string
  requireLiveWhatsAppSocket?: boolean
}

export class ApproveSendError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function pickSender(draft: DraftMessage, userId: string) {
  if (draft.agentRunId) {
    const run = await prisma.agentRun.findUnique({
      where: { id: draft.agentRunId },
      include: { agent: { select: { emailAccountId: true } } },
    })
    if (run?.agent?.emailAccountId) {
      const acct = await prisma.emailAccount.findFirst({
        where: { id: run.agent.emailAccountId, userId },
      })
      if (acct) return acct
    }
  }
  if (draft.campaignId) {
    const acct = await pickSenderForCampaign({ userId, campaignId: draft.campaignId })
    if (acct) return acct
  }
  return prisma.emailAccount.findFirst({ where: { userId, isDefault: true } })
}

async function resolveEmailRecipient(draft: DraftMessage, userId: string): Promise<string | null> {
  if (draft.leadId) {
    const lead = await prisma.lead.findFirst({
      where: { id: draft.leadId, leadList: { userId } },
      select: { email: true },
    })
    if (lead?.email) return lead.email
  }
  if (draft.contactId) {
    // Contact doesn't currently carry an email column; fall through.
  }
  if (draft.conversationId) {
    const c = await prisma.conversation.findFirst({
      where: { id: draft.conversationId, userId },
      select: { participantEmail: true },
    })
    if (c?.participantEmail) return c.participantEmail
  }
  return null
}

async function resolveLinkedinProfileId(draft: DraftMessage, userId: string): Promise<string | null> {
  if (draft.conversationId) {
    const c = await prisma.conversation.findFirst({
      where: { id: draft.conversationId, userId },
      select: { linkedinProfileId: true },
    })
    if (c?.linkedinProfileId) return c.linkedinProfileId
  }
  if (draft.contactId) {
    const ct = await prisma.contact.findFirst({
      where: { id: draft.contactId, userId },
      select: { profileId: true },
    })
    if (ct?.profileId) return ct.profileId
  }
  return null
}

/**
 * Promote a draft into a real send. Throws ApproveSendError on user-facing
 * problems (no recipient, no SMTP). Idempotent: races on the same draft
 * are blocked by the status guard in the route handler.
 */
export async function internalApproveAndSend(
  opts: ApproveOptions,
): Promise<{
  sentMessageId: string
  ok?: boolean
  sent?: boolean
  channel?: string
  waMeUrl?: string
  fallbackMode?: 'socket' | 'wa_me'
}> {
  const { draft, userId } = opts

  if (draft.channel === 'email') {
    const to = await resolveEmailRecipient(draft, userId)
    if (!to) throw new ApproveSendError(400, 'No recipient email on draft')

    const account = await pickSender(draft, userId)
    const hasConfiguredTransport =
      Boolean(account?.smtpHost && account?.smtpUser) ||
      account?.provider === 'ses' ||
      account?.provider === 'sendgrid' ||
      account?.provider === 'resend'
    if (!account || !hasConfiguredTransport) {
      throw new ApproveSendError(400, 'No SMTP sender configured for this user')
    }

    const rfcMessageId = draft.agentRunId
      ? buildAgentMessageId(draft.agentRunId, account.email)
      : undefined

    const msg = await prisma.emailMessage.create({
      data: {
        userId,
        emailAccountId: account.id,
        contactId: draft.contactId,
        to,
        subject: draft.subject ?? '(no subject)',
        body: draft.body,
        status: 'sent',
        ...(rfcMessageId && { messageId: rfcMessageId }),
        ...(draft.agentRunId && { agentRunId: draft.agentRunId }),
      },
    })

    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ?? ''
    const unsubToken = draft.agentRunId
      ? createUnsubscribeToken({ userId, email: to, agentRunId: draft.agentRunId })
      : null
    const listUnsubscribeUrl =
      unsubToken && appUrl ? `${appUrl}/api/booked/unsubscribe?t=${encodeURIComponent(unsubToken)}` : undefined

    const textBody = account.signature ? `${draft.body}\n\n${account.signature}` : draft.body
    const unsubLine = listUnsubscribeUrl ? `\n\nUnsubscribe: ${listUnsubscribeUrl}` : ''
    const fullText = `${textBody}${unsubLine}`
    const fullHtml = draft.htmlBody ?? `<p>${fullText.replace(/\n/g, '<br/>')}</p>`

    try {
      await sendViaAccount(account, {
        to,
        subject: draft.subject ?? '(no subject)',
        text: fullText,
        html: fullHtml,
        ...(rfcMessageId && { messageId: rfcMessageId }),
        ...(listUnsubscribeUrl && { listUnsubscribeUrl }),
      })
    } catch (err) {
      await prisma.emailMessage.delete({ where: { id: msg.id } }).catch(() => {})
      const errMsg = err instanceof Error ? err.message : String(err)
      throw new ApproveSendError(502, errMsg.slice(0, 500))
    }

    await prisma.draftMessage.update({
      where: { id: draft.id },
      data: { status: 'sent', sentAt: new Date(), approvedAt: new Date(), sentMessageId: msg.id },
    })

    if (draft.agentRunId) {
      const sentAt = new Date()
      await prisma.agentRun.updateMany({
        where: { id: draft.agentRunId, currentStep: 'awaiting_approval' },
        data: {
          status: 'active',
          currentStep: 'waiting_reply',
          lastMessageId: rfcMessageId ?? null,
          nextActionAt: addWorkingDays(sentAt, 3),
          attempts: 0,
          error: null,
        },
      }).catch(() => {})
      await prisma.agentEvent.create({
        data: {
          agentRunId: draft.agentRunId,
          type: 'email_sent',
          payload: { messageId: rfcMessageId ?? msg.id, via: 'outreach_queue' },
        },
      }).catch(() => {})
    }

    if (draft.leadId) {
      Activity.emailSent({
        userId,
        leadId: draft.leadId,
        subject: draft.subject ?? undefined,
        campaignId: draft.campaignId ?? undefined,
        sequenceStepId: draft.sequenceStepId ?? undefined,
        messageId: msg.id,
      }).catch(() => {})
    }
    return { sentMessageId: msg.id }
  }

  if (draft.channel === 'linkedin') {
    const profileId = await resolveLinkedinProfileId(draft, userId)
    if (!profileId) throw new ApproveSendError(400, 'No LinkedIn profileId for this draft')

    const action = await prisma.linkedInAction.create({
      data: {
        userId,
        profileId,
        actionType: 'chat_message',
        message: draft.body,
        leadId: draft.leadId,
        campaignId: draft.campaignId,
        status: 'pending',
      },
    })

    await prisma.draftMessage.update({
      where: { id: draft.id },
      data: { status: 'sent', sentAt: new Date(), approvedAt: new Date(), sentMessageId: action.id },
    })

    if (draft.leadId) {
      Activity.linkedInQueued({
        userId, leadId: draft.leadId, actionType: 'chat_message',
        campaignId: draft.campaignId ?? undefined,
        sequenceStepId: draft.sequenceStepId ?? undefined,
      }).catch(() => {})
    }
    return { sentMessageId: action.id }
  }

  if (draft.channel === 'whatsapp') {
    const now = new Date()
    let phone: string | null = null
    let participantName: string | null = null
    let targetConvId: string | null = draft.conversationId ?? null

    if (draft.leadId) {
      const lead = await prisma.lead.findFirst({
        where: { id: draft.leadId, leadList: { userId } },
        select: { firstName: true, lastName: true, phone: true },
      })
      if (lead) {
        participantName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || null
        if (lead.phone?.trim()) phone = lead.phone.trim()
      }
    }

    if (draft.conversationId) {
      const conv = await prisma.conversation.findFirst({
        where: { id: draft.conversationId, userId },
        select: { id: true, smsPhone: true, participantName: true },
      })
      if (conv) {
        targetConvId = conv.id
        if (!phone && conv.smsPhone?.trim()) phone = conv.smsPhone.trim()
        if (!participantName && conv.participantName) participantName = conv.participantName
      }
    }

    if (!phone && (draft.leadId || draft.contactId)) {
      const matchedConv = await prisma.conversation.findFirst({
        where: {
          userId,
          channel: 'whatsapp',
          smsPhone: { not: null },
          ...(draft.leadId ? { leadId: draft.leadId } : { contactId: draft.contactId }),
        },
        select: { id: true, smsPhone: true, participantName: true },
        orderBy: { lastMessageAt: 'desc' },
      })
      if (matchedConv) {
        if (!targetConvId) targetConvId = matchedConv.id
        if (matchedConv.smsPhone?.trim()) phone = matchedConv.smsPhone.trim()
        if (!participantName && matchedConv.participantName) participantName = matchedConv.participantName
      }
    }

    if (!phone && draft.agentRunId) {
      const run = await Promise.resolve(
        prisma.agentRun?.findFirst?.({
          where: { id: draft.agentRunId, agent: { userId } },
          select: { lead: { select: { firstName: true, lastName: true, phone: true } } },
        }),
      ).catch(() => null)
      if (run?.lead) {
        if (!participantName) {
          participantName =
            [run.lead.firstName, run.lead.lastName].filter(Boolean).join(' ').trim() || null
        }
        if (run.lead.phone?.trim()) phone = run.lead.phone.trim()
      }
    }

    const { normalizeWhatsAppDigits, recordManualWaMeSend, sendWhatsAppSmart } = await import(
      '@/lib/whatsapp/sendHelper'
    )
    const { ensureUserWaOrg } = await import('@/lib/whatsapp/whatsappService')

    const cleanPhone = normalizeWhatsAppDigits(phone)
    if (!cleanPhone) {
      throw new ApproveSendError(400, 'No recipient phone number linked to this WhatsApp draft')
    }

    const org = await ensureUserWaOrg(userId).catch(() => null)
    const optedOut = await Promise.resolve(
      prisma.wa_opt_out?.findFirst?.({
        where: {
          OR: [
            ...(org?.id ? [{ orgId: org.id, phone: cleanPhone }] : []),
            { userId, phone: cleanPhone },
          ],
        },
        select: { id: true },
      }),
    ).catch(() => null)
    if (optedOut) {
      throw new ApproveSendError(400, 'Recipient opted out via STOP')
    }

    let sentMessageId = `wa_${draft.id}`
    let recordedInInbox = false
    let waMeUrl: string | undefined = undefined
    let fallbackMode: 'socket' | 'wa_me' = 'wa_me'

    const smart = await sendWhatsAppSmart({
      userId,
      toPhone: cleanPhone,
      message: draft.body,
    })

    if (smart.ok) {
      sentMessageId = smart.messageId
      recordedInInbox = true
      fallbackMode = 'socket'
      waMeUrl = undefined
    } else {
      if (opts.requireLiveWhatsAppSocket) {
        throw new ApproveSendError(
          503,
          'No live WhatsApp socket connected — leaving draft pending for 1-click send',
        )
      }
      fallbackMode = 'wa_me'
      waMeUrl = smart.waMeUrl
      const manual = await recordManualWaMeSend({
        userId,
        toPhone: cleanPhone,
        leadName: participantName,
        message: draft.body,
      }).catch(() => null)
      if (manual?.messageId) {
        sentMessageId = manual.messageId
        recordedInInbox = true
      }
    }

    // Fallback persistence only if recordManualWaMeSend / sessionService mirroring was mocked out
    if (!recordedInInbox) {
      try {
        if (!targetConvId) {
          const existingConv = await prisma.conversation.findFirst({
            where: { userId, channel: 'whatsapp', smsPhone: cleanPhone },
            select: { id: true },
          })
          if (existingConv) {
            targetConvId = existingConv.id
          } else {
            const createdConv = await prisma.conversation.create({
              data: {
                userId,
                channel: 'whatsapp',
                smsPhone: cleanPhone,
                participantName: participantName || `+${cleanPhone}`,
                leadId: draft.leadId,
                contactId: draft.contactId,
                campaignId: draft.campaignId,
                lastMessageAt: now,
                lastSenderIsMe: true,
                unread: false,
              },
            })
            if (createdConv?.id) targetConvId = createdConv.id
          }
        }

        if (targetConvId) {
          const createdMsg = await prisma.message.create({
            data: {
              conversationId: targetConvId,
              direction: 'out',
              body: draft.body,
              sentAt: now,
            },
          })
          if (createdMsg?.id) sentMessageId = createdMsg.id
          await prisma.conversation
            .update({
              where: { id: targetConvId },
              data: { lastMessageAt: now, lastSenderIsMe: true, unread: false },
            })
            .catch(() => {})
        }
      } catch {
        // Non-fatal if conversation/message tables are mocked out
      }
    }

    await prisma.draftMessage.update({
      where: { id: draft.id },
      data: {
        status: 'sent',
        sentAt: now,
        approvedAt: now,
        sentMessageId,
      },
    })

    if (draft.agentRunId) {
      await prisma.agentRun
        .updateMany({
          where: { id: draft.agentRunId, currentStep: 'awaiting_approval' },
          data: {
            status: 'active',
            currentStep: 'waiting_reply',
            nextActionAt: addWorkingDays(now, 3),
            attempts: 0,
            error: null,
          },
        })
        .catch(() => {})
      await prisma.agentEvent
        .create({
          data: {
            agentRunId: draft.agentRunId,
            type: 'whatsapp_sent',
            payload: {
              to: cleanPhone,
              mode: fallbackMode === 'socket' ? 'baileys_embedded' : 'wa_me',
              messageId: sentMessageId,
              via: 'outreach_queue',
              message: draft.body.slice(0, 500),
            },
          },
        })
        .catch(() => {})
    }

    if (draft.leadId) {
      Activity.whatsappSent({
        userId,
        leadId: draft.leadId,
        campaignId: draft.campaignId ?? undefined,
        phone: cleanPhone,
      }).catch(() => {})
    }

    return {
      ok: true,
      sent: true,
      channel: 'whatsapp',
      sentMessageId,
      waMeUrl: smart.ok ? undefined : smart.waMeUrl,
      fallbackMode,
    }
  }

  throw new ApproveSendError(400, `Channel "${draft.channel}" not yet supported for approve-send`)
}
