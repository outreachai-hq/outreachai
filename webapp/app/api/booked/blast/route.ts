import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { buildFallbackColdDraft, generateSafeColdDraft } from '@/lib/booked/drafter'
import { applyTransition, sendAgentEmailForRun } from '@/lib/booked/runner'
import { ensureUserMeetingUrl, extractLinkedInProfileId } from '@/lib/linkedinAutoReply'

export const maxDuration = 60

export interface PreparedBlastDraft {
  runId: string
  leadName: string
  company: string | null
  to: string
  subject: string
  body: string
}

async function mirrorOutboundEmailToInbox(opts: {
  userId: string
  leadId: string
  leadFullName: string
  toEmail: string
  subject: string
  body: string
  externalId: string
  now: Date
}) {
  const threadKey = opts.toEmail.toLowerCase()
  const conv = await prisma.conversation.upsert({
    where: {
      userId_channel_emailThreadKey: {
        userId: opts.userId,
        channel: 'email',
        emailThreadKey: threadKey,
      },
    },
    update: {
      participantName: opts.leadFullName,
      participantEmail: opts.toEmail,
      subject: opts.subject,
      leadId: opts.leadId,
      lastSenderIsMe: true,
      unread: false,
      lastMessageAt: opts.now,
      syncedAt: opts.now,
    },
    create: {
      userId: opts.userId,
      channel: 'email',
      emailThreadKey: threadKey,
      participantName: opts.leadFullName,
      participantEmail: opts.toEmail,
      subject: opts.subject,
      leadId: opts.leadId,
      lastSenderIsMe: true,
      unread: false,
      lastMessageAt: opts.now,
      syncedAt: opts.now,
    },
    select: { id: true },
  })

  await prisma.message
    .create({
      data: {
        conversationId: conv.id,
        direction: 'out',
        body: opts.body,
        externalId: opts.externalId,
        sentAt: opts.now,
      },
    })
    .catch(() => {})
}

/**
 * POST /api/booked/blast
 * 1-Click Direct Multi-Channel Sender for Booked Agent runs:
 * - Sends personalized cold emails immediately via the user's connected EmailAccount (bypassing send-window deferrals)
 * - Prepares instant 1-Click Gmail Web / Mail App drafts when no mailbox is connected yet (or if SMTP fails)
 * - Syncs sent email threads to Unified Inbox + advances runs to `waiting_reply`
 * - Returns `linkedinLeadIds` so the client launches 1-Click LinkedIn Auto-DM simultaneously
 */
export async function POST(req: NextRequest) {
  const rawUserId = await getUserId(req)
  if (!rawUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const userId: string = rawUserId

  const body = await req.json().catch(() => ({}))

  // Quick 1-click Gmail Web / Mailto completion handler
  if (body?.action === 'mark_manual_sent' && typeof body?.runId === 'string') {
    const run = await prisma.agentRun.findFirst({
      where: { id: body.runId, agent: { userId } },
      include: { lead: true },
    })
    if (!run || !run.lead.email) {
      return NextResponse.json({ error: 'Run or lead email not found' }, { status: 404 })
    }
    const now = new Date()
    const subject =
      (typeof body.subject === 'string' && body.subject.trim()) ||
      run.emailSubject ||
      `Quick question for ${run.lead.firstName}`
    const emailBody =
      (typeof body.body === 'string' && body.body.trim()) || run.emailBody || ''
    const manualMsgId = `<gmail-web.${run.id}.${Date.now()}@outreachai.in>`

    await applyTransition(
      { ...run, emailSubject: subject, emailBody, completedAt: null },
      { type: 'EMAIL_SENT', messageId: manualMsgId, now },
      { userId, leadEmail: run.lead.email },
    )

    await prisma.agentEvent
      .create({
        data: {
          agentRunId: run.id,
          type: 'direct_gmail_email_sent',
          payload: { to: run.lead.email, subject },
        },
      })
      .catch(() => {})

    const fullName = `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim() || run.lead.email
    await mirrorOutboundEmailToInbox({
      userId,
      leadId: run.lead.id,
      leadFullName: fullName,
      toEmail: run.lead.email,
      subject,
      body: emailBody,
      externalId: manualMsgId,
      now,
    })

    return NextResponse.json({ ok: true, markedSent: true, runId: run.id })
  }

  // 1-Click Direct WhatsApp Sender (Embedded Baileys / Gateway + wa.me Quick-Send Fallback)
  if (
    (body?.action === 'send_whatsapp' || body?.action === 'mark_whatsapp_sent') &&
    typeof body?.runId === 'string'
  ) {
    const run = await prisma.agentRun.findFirst({
      where: { id: body.runId, agent: { userId } },
      include: {
        agent: { include: { user: { select: { id: true, name: true } } } },
        lead: true,
      },
    })
    if (!run) {
      return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
    }

    const origin = (req.nextUrl ?? new URL(req.url)).origin
    const meeting = await ensureUserMeetingUrl(userId, origin)
    const senderName = run.agent.user?.name || 'Our team'
    const defaultWaText =
      (run.emailBody && run.emailBody.length <= 650 ? run.emailBody : '') ||
      `Hi ${run.lead.firstName}${run.lead.company ? ` (${run.lead.company})` : ''} — ${run.agent.offerBrief.slice(0, 180)}${
        meeting?.url ? `\n\nGrab a quick 15-min slot here: ${meeting.url}` : ''
      }\n— ${senderName}`

    const messageText =
      (typeof body.message === 'string' && body.message.trim()) || defaultWaText
    const rawPhone =
      (typeof body.phone === 'string' && body.phone.trim()) || run.lead.phone || ''

    const {
      buildWaMeUrl,
      ensureUserWaOrg,
      getUserWaCountryCode,
      normalizeWhatsAppDigits,
      recordManualWaMeSend,
      sendWhatsAppSmart,
    } = await import('@/lib/whatsapp')

    if (!rawPhone) {
      return NextResponse.json({
        ok: true,
        needsPhone: true,
        runId: run.id,
        leadName: `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim(),
        company: run.lead.company,
        draftMessage: messageText,
      })
    }

    // A lead number saved without a country code ("7262887683") gets the user's own country code.
    const cleanDigits = normalizeWhatsAppDigits(rawPhone, await getUserWaCountryCode(userId))
    if (!cleanDigits) {
      return NextResponse.json(
        { error: 'Enter a valid WhatsApp number with country code (7–15 digits)' },
        { status: 400 },
      )
    }

    const org = await ensureUserWaOrg(userId).catch(() => null)
    const optedOut = await Promise.resolve(
      prisma.wa_opt_out?.findFirst?.({
        where: {
          OR: [
            ...(org?.id ? [{ orgId: org.id, phone: cleanDigits }] : []),
            { userId, phone: cleanDigits },
          ],
        },
        select: { id: true },
      }),
    ).catch(() => null)
    if (optedOut) {
      return NextResponse.json({ error: 'Recipient opted out via STOP' }, { status: 400 })
    }

    // Persist newly supplied phone onto Lead so future steps know it
    if (run.lead.phone !== cleanDigits) {
      try {
        await prisma.lead.update({ where: { id: run.lead.id }, data: { phone: cleanDigits } })
      } catch {}
    }

    const leadFullName = `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim()
    const mediaUrl =
      typeof body.mediaUrl === 'string' && body.mediaUrl.trim() ? body.mediaUrl.trim() : null
    const mediaType =
      typeof body.mediaType === 'string' && body.mediaType.trim() ? body.mediaType.trim() : null
    const mediaFilename =
      typeof body.mediaFilename === 'string' && body.mediaFilename.trim()
        ? body.mediaFilename.trim()
        : null
    const nextFollowUpAt = new Date(Date.now() + 3 * 86_400_000)

    if (body.action === 'mark_whatsapp_sent') {
      const rec = await recordManualWaMeSend({
        userId,
        toPhone: cleanDigits,
        leadName: leadFullName,
        message: messageText,
        mediaUrl,
        mediaType,
        mediaFilename,
      })
      try {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: {
            currentStep: 'waiting_reply',
            error: null,
            ...(!run.nextActionAt ? { nextActionAt: nextFollowUpAt } : {}),
          },
        })
      } catch {}
      try {
        await prisma.agentEvent.create({
          data: {
            agentRunId: run.id,
            type: 'whatsapp_sent',
            payload: {
              to: cleanDigits,
              mode: 'wa_me',
              messageId: rec.messageId,
              mediaUrl,
              message: messageText.slice(0, 500),
            },
          },
        })
      } catch {}
      return NextResponse.json({
        ok: true,
        sent: true,
        mode: 'wa_me',
        waMeUrl: buildWaMeUrl(cleanDigits, messageText, { mediaUrl, mediaType, mediaFilename }),
      })
    }

    const smart = await sendWhatsAppSmart({
      userId,
      toPhone: cleanDigits,
      message: messageText,
      mediaUrl,
      mediaType,
      mediaFilename,
    })

    if (smart.ok) {
      try {
        await prisma.agentRun.update({
          where: { id: run.id },
          data: {
            currentStep: 'waiting_reply',
            error: null,
            ...(!run.nextActionAt ? { nextActionAt: nextFollowUpAt } : {}),
          },
        })
      } catch {}
      try {
        await prisma.agentEvent.create({
          data: {
            agentRunId: run.id,
            type: 'whatsapp_sent',
            payload: {
              to: cleanDigits,
              mode: smart.mode,
              messageId: smart.messageId,
              message: messageText.slice(0, 500),
            },
          },
        })
      } catch {}
      return NextResponse.json({
        ok: true,
        sent: true,
        mode: smart.mode,
        messageId: smart.messageId,
      })
    }

    // No wa.me link means the number cannot be reached at all (e.g. not on WhatsApp).
    if (!smart.waMeUrl) {
      return NextResponse.json({ error: smart.reason, phone: cleanDigits }, { status: 400 })
    }

    return NextResponse.json({
      ok: true,
      sent: false,
      fallbackMode: 'wa_me',
      waMeUrl: smart.waMeUrl,
      phone: cleanDigits,
      leadName: leadFullName,
      company: run.lead.company,
      draftMessage: messageText,
    })
  }

  const channels: 'both' | 'email' | 'linkedin' =
    body?.channels === 'email' || body?.channels === 'linkedin' ? body.channels : 'both'
  const runIds = Array.isArray(body?.runIds)
    ? body.runIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : []

  const runs = await prisma.agentRun.findMany({
    where: {
      agent: { userId },
      // Never re-open runs the user closed or that already finished.
      status: { in: ['active', 'failed'] },
      ...(runIds.length > 0
        ? { id: { in: runIds.slice(0, 100) } }
        : {
            currentStep: { in: ['research', 'draft', 'awaiting_approval', 'send', 'failed'] },
          }),
    },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      agent: {
        include: {
          user: { select: { id: true, name: true } },
        },
      },
      lead: true,
    },
  })

  if (runs.length === 0) {
    return NextResponse.json(
      { error: 'No unsent Booked Agent leads found to message.' },
      { status: 400 },
    )
  }

  const origin = (req.nextUrl ?? new URL(req.url)).origin
  const meeting = await ensureUserMeetingUrl(userId, origin)

  // Leave headroom under maxDuration; unsent runs stay put for the next click.
  const deadline = Date.now() + 45_000
  let remaining = 0
  let alreadyContacted = 0
  let emailsSent = 0
  let emailsFailed = 0
  let emailNeedsSetup = false
  const emailErrors: string[] = []
  const linkedinLeadIds: string[] = []
  const preparedDrafts: PreparedBlastDraft[] = []

  async function ensureDraftForRun(r: (typeof runs)[number]): Promise<{ subject: string; body: string }> {
    let subject = r.emailSubject?.trim() || ''
    let emailBody = r.emailBody?.trim() || ''

    if (!subject || !emailBody) {
      const senderName = r.agent.user.name || 'Outreach Team'
      const generated = await generateSafeColdDraft({
        userId,
        offerBrief: r.agent.offerBrief,
        senderName,
        lead: r.lead,
      })
      if (generated.ok) {
        subject = generated.draft.subject
        emailBody = generated.draft.body
      } else {
        const fallback = buildFallbackColdDraft({
          offerBrief: r.agent.offerBrief,
          senderName,
          lead: r.lead,
        })
        subject = fallback.subject
        emailBody = fallback.body
      }
    }

    if (meeting.url && !emailBody.includes('/meet/')) {
      emailBody = `${emailBody}\n\nP.S. You can also grab a quick 15-min slot directly here: ${meeting.url}`
    }

    return { subject, body: emailBody }
  }

  // 1. Collect LinkedIn lead IDs when LinkedIn channel is requested
  if (channels === 'both' || channels === 'linkedin') {
    const seenLeads = new Set<string>()
    for (const r of runs) {
      if (extractLinkedInProfileId(r.lead.linkedinUrl) && !seenLeads.has(r.lead.id)) {
        seenLeads.add(r.lead.id)
        linkedinLeadIds.push(r.lead.id)
      }
      // Clear any stale 401 AI error on the run
      if (r.error) {
        await prisma.agentRun
          .update({
            where: { id: r.id },
            data: { error: null },
          })
          .catch(() => {})
      }
    }
  }

  // 2. Direct Email Sending via user's connected EmailAccount (or prepare instant Gmail Web drafts)
  if (channels === 'both' || channels === 'email') {
    const emailAccountCount = await prisma.emailAccount.count({ where: { userId } })
    if (emailAccountCount === 0) {
      emailNeedsSetup = true
      // Pre-build personalized drafts for up to 15 leads so user can send in 1 click via Gmail Web immediately!
      for (const r of runs.slice(0, 15)) {
        const toEmail = r.lead.email?.trim()
        if (!toEmail || r.lastMessageId) continue
        const draft = await ensureDraftForRun(r)
        if (!r.emailSubject || !r.emailBody || r.error) {
          await prisma.agentRun
            .update({
              where: { id: r.id },
              data: { emailSubject: draft.subject, emailBody: draft.body, error: null },
            })
            .catch(() => {})
        }
        preparedDrafts.push({
          runId: r.id,
          leadName: `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail,
          company: r.lead.company ?? null,
          to: toEmail,
          subject: draft.subject,
          body: draft.body,
        })
      }
    } else {
      const now = new Date()
      const alreadyEmailed = new Set(
        (
          await prisma.emailMessage.findMany({
            where: { agentRunId: { in: runs.map((r) => r.id) } },
            select: { agentRunId: true },
            distinct: ['agentRunId'],
          })
        ).map((m) => m.agentRunId),
      )

      for (const r of runs) {
        const toEmail = r.lead.email?.trim()
        if (!toEmail) continue
        if (r.lastMessageId || alreadyEmailed.has(r.id)) {
          alreadyContacted++
          continue
        }
        if (Date.now() > deadline) {
          remaining++
          continue
        }

        // Claim the run so the cron tick (or a second click) can't send it concurrently.
        const claimed = await prisma.agentRun.updateMany({
          where: {
            id: r.id,
            OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
          },
          data: { lockedUntil: new Date(Date.now() + 5 * 60_000) },
        })
        if (claimed.count === 0) {
          remaining++
          continue
        }
        let keepLock = false

        const { subject, body: emailBody } = await ensureDraftForRun(r)

        try {
          const sendRes = await sendAgentEmailForRun({
            runId: r.id,
            userId,
            emailAccountId: r.agent.emailAccountId,
            timezone: r.agent.timezone || 'Asia/Kolkata',
            companyAddress: r.agent.companyAddress,
            to: toEmail,
            leadId: r.lead.id,
            subject,
            body: emailBody,
            ignoreSendWindow: true,
          })

          if ('sent' in sendRes && sendRes.sent) {
            emailsSent++
            keepLock = true // applyTransition below clears the lock

            await applyTransition(
              { ...r, emailSubject: subject, emailBody, completedAt: null },
              { type: 'EMAIL_SENT', messageId: sendRes.messageId, now },
              { userId, leadEmail: toEmail },
            )

            await prisma.draftMessage
              .updateMany({
                where: { agentRunId: r.id, status: 'pending' },
                data: { status: 'sent' },
              })
              .catch(() => {})

            await prisma.agentEvent
              .create({
                data: {
                  agentRunId: r.id,
                  type: 'direct_blast_email_sent',
                  payload: { to: toEmail, subject },
                },
              })
              .catch(() => {})

            const fullName = `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail
            await mirrorOutboundEmailToInbox({
              userId,
              leadId: r.lead.id,
              leadFullName: fullName,
              toEmail,
              subject,
              body: emailBody,
              externalId: sendRes.messageId,
              now,
            })
          } else {
            emailsFailed++
            emailErrors.push(
              'skippedReason' in sendRes && sendRes.skippedReason === 'suppressed'
                ? `${toEmail}: unsubscribed, not sent`
                : `${toEmail}: mailbox daily limit reached, try again tomorrow`,
            )
            if (preparedDrafts.length < 15) {
              preparedDrafts.push({
                runId: r.id,
                leadName: `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail,
                company: r.lead.company ?? null,
                to: toEmail,
                subject,
                body: emailBody,
              })
            }
          }
        } catch (err) {
          emailsFailed++
          emailErrors.push(
            `${toEmail}: ${err instanceof Error ? err.message : 'SMTP send failed'}`,
          )
          if (preparedDrafts.length < 15) {
            preparedDrafts.push({
              runId: r.id,
              leadName: `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail,
              company: r.lead.company ?? null,
              to: toEmail,
              subject,
              body: emailBody,
            })
          }
        } finally {
          if (!keepLock) {
            await prisma.agentRun
              .update({ where: { id: r.id }, data: { lockedUntil: null } })
              .catch(() => {})
          }
        }
      }
    }
  }

  return NextResponse.json({
    ok: true,
    emailsSent,
    emailsFailed,
    emailNeedsSetup,
    alreadyContacted,
    remaining,
    emailErrors: emailErrors.slice(0, 5),
    preparedDrafts,
    linkedinLeadIds,
    meetingUrl: meeting.url,
  })
}
