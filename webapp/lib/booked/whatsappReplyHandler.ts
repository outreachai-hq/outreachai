import { prisma } from '@/lib/prisma'
import { runWorkflowsForEvent } from '@/lib/workflowEngine'
import { normalizeWhatsAppDigits, buildWaMeUrl, sendWhatsAppSmart } from '@/lib/whatsapp/sendHelper'
import { ensureUserWaOrg } from '@/lib/whatsapp/whatsappService'
import { applyTransition } from './runner'
import { buildBookingProposalEmail, classifyReplyV2, generateObjectionRebuttal } from './classifier'
import { createBookingRunToken } from './tokens'
import type { ReplyLabel } from './machine'

const STOP_RE = /^(stop|unsubscribe|opt\s*out|remove\s*me|do\s*not\s*message)\b/i
const CONFIRM_RE = /^(1|confirm|confirmed|yes\s*confirm|i\s*will\s*attend)\s*[.!]?$/i
const RESCHEDULE_RE = /^(2|reschedule|change\s*time|need\s*another\s*slot)\b/i

function formatBookingDateInTz(date: Date, timezone: string | null | undefined): string {
  const fmtOpts: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  }
  try {
    return new Intl.DateTimeFormat('en-US', {
      ...fmtOpts,
      timeZone: timezone || 'UTC',
    }).format(date)
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      ...fmtOpts,
      timeZone: 'UTC',
    }).format(date)
  }
}

function classifyFastKeywordFallback(text: string): { label: ReplyLabel; confidence: number } {
  const t = text.trim().toLowerCase()
  if (/out of office|on vacation|annual leave|away until/i.test(t)) {
    return { label: 'out_of_office', confidence: 0.98 }
  }
  if (/not interested|no thanks|stop|unsubscribe|remove me/i.test(t)) {
    return { label: 'not_interested', confidence: 0.96 }
  }
  if (
    /\b(yes|sure|interested|sounds good|let'?s chat|send calendar|book|schedule|tuesday|thursday|tomorrow|pricing|demo|call)\b/i.test(
      t,
    )
  ) {
    return { label: 'interested', confidence: 0.92 }
  }
  if (/\b(budget|expensive|next quarter|already use|competitor|too busy)\b/i.test(t)) {
    return { label: 'objection', confidence: 0.85 }
  }
  if (t.includes('?')) {
    return { label: 'question', confidence: 0.8 }
  }
  return { label: 'other', confidence: 0.5 }
}

export interface InboundWhatsAppProcessResult {
  handledKind: 'opt_out' | 'booking_confirmed' | 'booking_reschedule' | 'booked_run' | 'none'
  classification?: ReplyLabel
  runId?: string
  bookingId?: string
  autoReplyText?: string | null
  autoReplySent?: boolean
  waMeFallbackUrl?: string | null
  draftId?: string | null
}

export async function handleInboundWhatsAppMessage(opts: {
  userId: string
  fromPhone: string
  body: string
  orgId?: string | null
}): Promise<InboundWhatsAppProcessResult> {
  const digits = normalizeWhatsAppDigits(opts.fromPhone)
  const text = (opts.body || '').trim()
  if (!digits || !text) return { handledKind: 'none' }

  const tail10 = digits.slice(-10)

  const [matchedLead, existingConv] = await Promise.all([
    Promise.resolve(
      prisma.lead?.findFirst?.({
        where: {
          leadList: { userId: opts.userId },
          phone: { contains: tail10 },
        },
        select: { id: true, email: true },
      }),
    ).catch(() => null),
    Promise.resolve(
      prisma.conversation?.findFirst?.({
        where: {
          userId: opts.userId,
          channel: 'whatsapp',
          smsPhone: { contains: tail10 },
        },
        select: { id: true },
      }),
    ).catch(() => null),
  ])

  // Fire workflow trigger for inbound WhatsApp reply (awaited so serverless never freezes early)
  await runWorkflowsForEvent('whatsapp.reply_received', opts.userId, {
    phone: digits,
    body: text,
    channel: 'whatsapp',
    leadId: matchedLead?.id ?? undefined,
    conversationId: existingConv?.id ?? undefined,
  }).catch(() => {})

  // ── 1. Global STOP / Opt-out handling ──────────────────────────────────────
  if (STOP_RE.test(text)) {
    const resolvedOrg = opts.orgId
      ? { id: opts.orgId }
      : await ensureUserWaOrg(opts.userId).catch(() => null)

    if (resolvedOrg?.id) {
      await Promise.resolve(
        prisma.wa_opt_out?.upsert?.({
          where: { orgId_phone: { orgId: resolvedOrg.id, phone: digits } },
          update: { reason: 'STOP', source: 'inbound_whatsapp' },
          create: {
            orgId: resolvedOrg.id,
            userId: opts.userId,
            phone: digits,
            reason: 'STOP',
            source: 'inbound_whatsapp',
          },
        }),
      ).catch(() => {})
    }

    try {
      await prisma.lead.updateMany({
        where: {
          leadList: { userId: opts.userId },
          phone: { contains: tail10 },
        },
        data: { status: 'unsubscribed' },
      })
    } catch {}

    // Close ALL active AgentRun rows for matching leads
    try {
      await prisma.agentRun.updateMany({
        where: {
          status: { in: ['active', 'paused'] },
          agent: { userId: opts.userId },
          lead: { phone: { contains: tail10 } },
        },
        data: {
          status: 'completed',
          currentStep: 'closed',
          nextActionAt: null,
          completedAt: new Date(),
          error: 'unsubscribed_whatsapp_stop',
        },
      })
    } catch {}

    // Stop ALL active CampaignLead sequences for matching leads
    try {
      await prisma.campaignLead.updateMany({
        where: {
          status: { in: ['pending', 'in_progress'] },
          campaign: { userId: opts.userId },
          lead: { phone: { contains: tail10 } },
        },
        data: {
          status: 'unsubscribed',
          autoStopped: true,
          stoppedReason: 'unsubscribe',
          nextActionAt: null,
        },
      })
    } catch {}

    try {
      await prisma.wa_broadcast_recipient.updateMany({
        where: {
          phone: { contains: tail10 },
          status: 'pending',
          broadcast: { userId: opts.userId },
        },
        data: { status: 'skipped', error: 'Recipient replied STOP' },
      })
    } catch {}

    // Cancel pending WhatsApp DraftMessage rows for matching leads / conversations
    try {
      const [matchingLeads, matchingConvs] = await Promise.all([
        Promise.resolve(
          prisma.lead?.findMany?.({
            where: { leadList: { userId: opts.userId }, phone: { contains: tail10 } },
            select: { id: true },
          }),
        ).catch(() => []),
        Promise.resolve(
          prisma.conversation?.findMany?.({
            where: { userId: opts.userId, channel: 'whatsapp', smsPhone: { contains: tail10 } },
            select: { id: true },
          }),
        ).catch(() => []),
      ])
      const leadIds = Array.isArray(matchingLeads) ? matchingLeads.map((l) => l.id) : []
      if (matchedLead?.id && !leadIds.includes(matchedLead.id)) leadIds.push(matchedLead.id)
      const convIds = Array.isArray(matchingConvs) ? matchingConvs.map((c) => c.id) : []
      if (existingConv?.id && !convIds.includes(existingConv.id)) convIds.push(existingConv.id)

      const draftOr: Array<Record<string, unknown>> = []
      if (leadIds.length > 0) draftOr.push({ leadId: { in: leadIds } })
      if (convIds.length > 0) draftOr.push({ conversationId: { in: convIds } })
      if (draftOr.length > 0) {
        await prisma.draftMessage.updateMany({
          where: {
            userId: opts.userId,
            channel: 'whatsapp',
            status: { in: ['pending', 'edited', 'approved'] },
            OR: draftOr,
          },
          data: {
            status: 'rejected',
            rejectedAt: new Date(),
          },
        })
      }
    } catch {}

    // Cancel pending wa_scheduled_message rows for that phone
    try {
      await prisma.wa_scheduled_message.deleteMany({
        where: {
          ...(resolvedOrg?.id ? { orgId: resolvedOrg.id } : { org: { userId: opts.userId } }),
          chatId: { contains: tail10 },
          status: { in: ['pending', 'awaiting_phone'] },
        },
      })
    } catch {}

    await runWorkflowsForEvent('whatsapp.opt_out', opts.userId, {
      phone: digits,
      leadId: matchedLead?.id ?? undefined,
      conversationId: existingConv?.id ?? undefined,
      body: text,
    }).catch(() => {})

    return { handledKind: 'opt_out' }
  }

  // ── 2. Upcoming Meeting Reminder Replies (CONFIRM / RESCHEDULE) ────────────
  const upcomingBooking = await prisma.booking
    .findFirst({
      where: {
        status: 'confirmed',
        startAt: { gte: new Date(Date.now() - 30 * 60_000) },
        meetingPage: { userId: opts.userId },
        guestPhone: { contains: tail10 },
      },
      include: { meetingPage: true },
      orderBy: { startAt: 'asc' },
    })
    .catch(() => null)

  if (upcomingBooking && CONFIRM_RE.test(text)) {
    await prisma.booking.update({
      where: { id: upcomingBooking.id },
      data: { whatsappConfirmed: true },
    })
    const formattedWhen = formatBookingDateInTz(
      upcomingBooking.startAt,
      upcomingBooking.meetingPage.timezone,
    )
    const confirmReply = `Confirmed! You're locked in for ${upcomingBooking.meetingPage.title} on ${formattedWhen}. Looking forward to speaking!`
    const sent = await sendWhatsAppSmart({
      userId: opts.userId,
      toPhone: digits,
      message: confirmReply,
    }).catch(() => null)

    await runWorkflowsForEvent('booking.whatsapp_confirmed', opts.userId, {
      bookingId: upcomingBooking.id,
      guestEmail: upcomingBooking.guestEmail,
      guestPhone: digits,
      startAt: upcomingBooking.startAt.toISOString(),
    }).catch(() => {})

    return {
      handledKind: 'booking_confirmed',
      bookingId: upcomingBooking.id,
      autoReplyText: confirmReply,
      autoReplySent: Boolean(sent?.ok),
      waMeFallbackUrl: sent && !sent.ok ? sent.waMeUrl : null,
    }
  }

  if (upcomingBooking && RESCHEDULE_RE.test(text)) {
    await prisma.booking.update({
      where: { id: upcomingBooking.id },
      data: { status: 'cancelled' },
    })
    await Promise.resolve(
      prisma.wa_scheduled_message?.deleteMany?.({
        where: {
          bookingId: upcomingBooking.id,
          status: { in: ['pending', 'awaiting_phone'] },
        },
      }),
    ).catch(() => {})
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://outreachai.in').replace(/\/$/, '')
    const rescheduleUrl = `${appUrl}/meet/${upcomingBooking.meetingPage.slug}?phone=${encodeURIComponent(digits)}`
    const reschedReply = `No problem, ${upcomingBooking.guestName}! I released your previous slot — grab any new time that works best here: ${rescheduleUrl}`
    const sent = await sendWhatsAppSmart({
      userId: opts.userId,
      toPhone: digits,
      message: reschedReply,
    }).catch(() => null)

    return {
      handledKind: 'booking_reschedule',
      bookingId: upcomingBooking.id,
      autoReplyText: reschedReply,
      autoReplySent: Boolean(sent?.ok),
      waMeFallbackUrl: sent && !sent.ok ? sent.waMeUrl : null,
    }
  }

  // ── 3. Autonomous Booked Agent Reply Classification & $2.00 Metering ───────
  const matchedRun = await prisma.agentRun
    .findFirst({
      where: {
        status: 'active',
        agent: { userId: opts.userId },
        lead: { phone: { contains: tail10 } },
      },
      include: {
        agent: true,
        lead: true,
      },
      orderBy: { createdAt: 'desc' },
    })
    .catch(() => null)

  if (!matchedRun) {
    return { handledKind: 'none' }
  }

  const now = new Date()

  // Step A: Transition run to classifying via REPLY_DETECTED
  await applyTransition(
    matchedRun,
    { type: 'REPLY_DETECTED', replyBody: text, now },
    { userId: opts.userId, leadEmail: matchedRun.lead.email },
  )

  // Reload fresh run row after REPLY_DETECTED
  const classifyingRun = await prisma.agentRun.findUnique({
    where: { id: matchedRun.id },
    include: { agent: true, lead: true },
  })
  if (!classifyingRun) return { handledKind: 'none' }

  // Step B: Classify via LLM (falling back cleanly to deterministic keyword classifier)
  let label: ReplyLabel = 'other'
  let confidence = 0.75
  try {
    const llmRes = await classifyReplyV2({
      userId: opts.userId,
      replyText: text,
      subject: classifyingRun.emailSubject,
      originalBody: classifyingRun.emailBody,
    })
    if (llmRes.label !== 'other' || llmRes.confidence >= 0.65) {
      label = llmRes.label
      confidence = llmRes.confidence
    } else {
      const fb = classifyFastKeywordFallback(text)
      label = fb.label
      confidence = fb.confidence
    }
  } catch {
    const fb = classifyFastKeywordFallback(text)
    label = fb.label
    confidence = fb.confidence
  }

  // Step C: Apply REPLY_CLASSIFIED (automatically charges $2.00 positive_reply on 'interested'!)
  await applyTransition(
    classifyingRun,
    { type: 'REPLY_CLASSIFIED', label, confidence, now },
    { userId: opts.userId, leadEmail: classifyingRun.lead.email },
  )

  // Step D: Build outbound WhatsApp reply for interested / objection / question
  if (label !== 'interested' && label !== 'objection' && label !== 'question') {
    return {
      handledKind: 'booked_run',
      classification: label,
      runId: classifyingRun.id,
      autoReplyText: null,
      autoReplySent: false,
    }
  }

  const [owner, meetingPage] = await Promise.all([
    prisma.user.findUnique({ where: { id: opts.userId }, select: { name: true } }),
    classifyingRun.agent.meetingPageId
      ? prisma.meetingPage.findUnique({ where: { id: classifyingRun.agent.meetingPageId } })
      : prisma.meetingPage.findFirst({ where: { userId: opts.userId, active: true } }),
  ])

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://outreachai.in').replace(/\/$/, '')
  const runToken = createBookingRunToken(classifyingRun.id)
  const bookingUrl = meetingPage
    ? `${appUrl}/meet/${meetingPage.slug}?r=${encodeURIComponent(runToken)}&phone=${encodeURIComponent(digits)}`
    : `${appUrl}/booked`

  let replyMessage = ''
  if (label === 'interested') {
    const proposal = buildBookingProposalEmail({
      leadFirstName: classifyingRun.lead.firstName,
      senderName: owner?.name || 'Team',
      originalSubject: classifyingRun.emailSubject || 'Quick chat',
      bookingUrl,
    })
    replyMessage = proposal.body
  } else {
    try {
      const reb = await generateObjectionRebuttal({
        userId: opts.userId,
        offerBrief: classifyingRun.agent.offerBrief || '',
        senderName: owner?.name || 'Team',
        leadFirstName: classifyingRun.lead.firstName,
        company: classifyingRun.lead.company,
        originalSubject: classifyingRun.emailSubject || 'Quick question',
        replyBody: text,
        rebuttalNumber: (classifyingRun.rebuttalsSent ?? 0) + 1,
      })
      if (reb.ok && reb.draft) {
        replyMessage = `${reb.draft.body}\n\nCalendar if helpful: ${bookingUrl}`
      }
    } catch {}
    if (!replyMessage) {
      replyMessage = `Thanks for the quick note, ${classifyingRun.lead.firstName}! Happy to keep it super brief — if a 15-min slot ever makes sense, here's my calendar: ${bookingUrl}`
    }
  }

  const isAutopilot = classifyingRun.agent.mode === 'autopilot'
  let autoReplySent = false
  let waMeFallbackUrl: string | null = buildWaMeUrl(digits, replyMessage)
  let draftId: string | null = null

  if (isAutopilot) {
    const sent = await sendWhatsAppSmart({
      userId: opts.userId,
      toPhone: digits,
      message: replyMessage,
    }).catch(() => null)

    if (sent?.ok) {
      autoReplySent = true
      waMeFallbackUrl = null
      const freshAfterClassify = await prisma.agentRun.findUnique({
        where: { id: classifyingRun.id },
      })
      if (freshAfterClassify && label === 'interested') {
        await applyTransition(
          freshAfterClassify,
          { type: 'MEETING_LINK_SENT', messageId: sent.messageId, now: new Date() },
          { userId: opts.userId, leadEmail: classifyingRun.lead.email },
        ).catch(() => {})
      }
    }
  }

  if (!autoReplySent) {
    const draft = await prisma.draftMessage
      .create({
        data: {
          userId: opts.userId,
          leadId: classifyingRun.leadId,
          agentRunId: classifyingRun.id,
          conversationId: existingConv?.id ?? null,
          channel: 'whatsapp',
          subject: `WhatsApp reply to ${classifyingRun.lead.firstName}`,
          body: replyMessage,
          status: 'pending',
        },
      })
      .catch(() => null)
    draftId = draft?.id ?? null
  }

  await prisma.agentEvent
    .create({
      data: {
        agentRunId: classifyingRun.id,
        type: 'whatsapp_reply_processed',
        payload: {
          inboundBody: text.slice(0, 500),
          classification: label,
          confidence,
          autoReplySent,
          draftId,
        },
      },
    })
    .catch(() => {})

  return {
    handledKind: 'booked_run',
    classification: label,
    runId: classifyingRun.id,
    autoReplyText: replyMessage,
    autoReplySent,
    waMeFallbackUrl,
    draftId,
  }
}
