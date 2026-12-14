// Plan 2 (Iter 12) — send a reply on a conversation.
//
// Channel-aware: routes to SMTP for email conversations and queues a
// LinkedInAction for LinkedIn conversations. SMS / WhatsApp not wired yet.

import { NextRequest, NextResponse } from 'next/server'
import nodemailer from 'nodemailer'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { safeDecrypt } from '@/lib/encryption'
import { classifyReplyIfNeeded } from '@/lib/classifyReply'
import { runWorkflowsForEvent } from '@/lib/workflowEngine'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const userId = session.user.id

  const conv = await prisma.conversation.findFirst({ where: { id, userId } })
  if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await req.json().catch(() => ({}))
  const text = typeof body.body === 'string' ? body.body : ''
  if (!text.trim()) return NextResponse.json({ error: 'body required' }, { status: 400 })

  const direction: 'in' | 'out' = body.direction === 'in' ? 'in' : 'out'

  const now = new Date()

  // ── EMAIL ──────────────────────────────────────────────────────────────────
  if (conv.channel === 'email') {
    if (!conv.participantEmail) {
      return NextResponse.json({ error: 'Conversation has no recipient email' }, { status: 400 })
    }

    const account = await prisma.emailAccount.findFirst({
      where: { userId, isDefault: true, smtpHost: { not: null } },
    })
    if (!account?.smtpHost) {
      return NextResponse.json({ error: 'No default SMTP mailbox configured' }, { status: 400 })
    }

    // Persist EmailMessage so opens/clicks can be tracked under existing
    // tracking-pixel infra.
    const msg = await prisma.emailMessage.create({
      data: {
        userId,
        emailAccountId: account.id,
        to: conv.participantEmail,
        subject: conv.subject ? `Re: ${conv.subject.replace(/^re:\s*/i, '')}` : '(no subject)',
        body: text,
        status: 'sent',
      },
    })

    const transport = nodemailer.createTransport({
      host: account.smtpHost!,
      port: account.smtpPort ?? 587,
      secure: (account.smtpPort ?? 587) === 465,
      auth: { user: account.smtpUser!, pass: safeDecrypt(account.smtpPass) ?? '' },
    })

    try {
      await transport.sendMail({
        from: `"${account.name}" <${account.email}>`,
        to: conv.participantEmail,
        subject: conv.subject ? `Re: ${conv.subject.replace(/^re:\s*/i, '')}` : '(no subject)',
        text,
      })
    } catch (err) {
      // Roll back EmailMessage since the send failed
      await prisma.emailMessage.delete({ where: { id: msg.id } }).catch(() => {})
      return NextResponse.json(
        { error: `Failed to send: ${err instanceof Error ? err.message : 'SMTP error'}` },
        { status: 502 }
      )
    }

    const message = await prisma.message.create({
      data: {
        conversationId: conv.id,
        direction,
        body: text,
        externalId: msg.trackingId,
        sentAt: now,
      },
    })

    await prisma.conversation.update({
      where: { id: conv.id },
      data: { lastMessageAt: now, lastSenderIsMe: direction === 'out', unread: direction === 'in' },
    })

    if (direction === 'in') {
      classifyReplyIfNeeded(userId, conv.id).catch(() => {})
      runWorkflowsForEvent('conversation.reply_received', userId, {
        conversationId: id,
        channel: conv.channel,
        leadId: conv.leadId ?? undefined,
      }).catch(() => {})
    }

    return NextResponse.json({ message }, { status: 201 })
  }

  // ── LINKEDIN ───────────────────────────────────────────────────────────────
  if (conv.channel === 'linkedin') {
    if (!conv.linkedinProfileId) {
      return NextResponse.json({ error: 'Conversation has no LinkedIn profile id' }, { status: 400 })
    }

    const action = await prisma.linkedInAction.create({
      data: {
        userId,
        profileId: conv.linkedinProfileId,
        profileUrl: conv.participantUrl,
        actionType: 'chat_message',
        message: text,
      },
    })

    const message = await prisma.message.create({
      data: {
        conversationId: conv.id,
        direction,
        body: text,
        externalId: action.id,
        sentAt: now,
      },
    })

    await prisma.conversation.update({
      where: { id: conv.id },
      data: { lastMessageAt: now, lastSenderIsMe: direction === 'out', unread: direction === 'in' },
    })

    if (direction === 'in') {
      classifyReplyIfNeeded(userId, conv.id).catch(() => {})
      runWorkflowsForEvent('conversation.reply_received', userId, {
        conversationId: id,
        channel: conv.channel,
        leadId: conv.leadId ?? undefined,
      }).catch(() => {})
    }

    return NextResponse.json(
      { message, note: 'Queued for the Chrome extension to deliver on next LinkedIn page visit.' },
      { status: 201 }
    )
  }

  // ── WHATSAPP (Native OutreachAI Baileys Engine + 1-Click wa.me Handoff) ────
  if (conv.channel === 'whatsapp') {
    const { normalizeWhatsAppDigits, recordManualWaMeSend, sendWhatsAppSmart } = await import(
      '@/lib/whatsapp/sendHelper'
    )
    const { ensureUserWaOrg } = await import('@/lib/whatsapp/whatsappService')

    const cleanPhone = normalizeWhatsAppDigits(conv.smsPhone || conv.participantEmail)
    if (!cleanPhone) {
      return NextResponse.json(
        { error: 'Conversation has no valid WhatsApp phone number' },
        { status: 400 },
      )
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
      return NextResponse.json({ error: 'Recipient opted out via STOP' }, { status: 400 })
    }

    // Ensure smsPhone is normalized on the Conversation before mirroring so
    // persistWaMessageRecord -> mirrorWaMessageToUnifiedInbox attaches to THIS thread.
    if (conv.smsPhone !== cleanPhone) {
      await Promise.resolve(
        prisma.conversation.update({
          where: { id: conv.id },
          data: { smsPhone: cleanPhone },
        }),
      ).catch(() => {})
    }

    const smart = await sendWhatsAppSmart({
      userId,
      toPhone: cleanPhone,
      message: text,
    })

    if (smart.ok) {
      // persistWaMessageRecord -> mirrorWaMessageToUnifiedInbox already created the Message row.
      // Retrieve it rather than inserting a duplicate row!
      let message = await Promise.resolve(
        prisma.message.findFirst({
          where: {
            conversationId: conv.id,
            OR: [
              { externalId: smart.messageId },
              {
                direction: 'out',
                body: text,
                sentAt: { gte: new Date(now.getTime() - 10_000) },
              },
            ],
          },
          orderBy: { sentAt: 'desc' },
        }),
      ).catch(() => null)

      if (!message) {
        message = await prisma.message.create({
          data: {
            conversationId: conv.id,
            direction: 'out',
            body: text,
            externalId: smart.messageId,
            sentAt: now,
          },
        })
      }

      await prisma.conversation.update({
        where: { id: conv.id },
        data: { smsPhone: cleanPhone, lastMessageAt: now, lastSenderIsMe: true, unread: false },
      })

      return NextResponse.json({ ok: true, mode: smart.mode, message }, { status: 201 })
    }

    // Serverless / QR disconnected: log manual wa.me handoff to both /whatsapp & /inbox
    // and return 200 with waMeUrl so /inbox opens WhatsApp Web seamlessly!
    const shouldLogManual = body.logManualWaMe !== false
    let message: Awaited<ReturnType<typeof prisma.message.create>> | null = null

    if (shouldLogManual) {
      const manual = await recordManualWaMeSend({
        userId,
        toPhone: cleanPhone,
        leadName: conv.participantName,
        message: text,
      }).catch(() => null)

      if (manual?.messageId) {
        message = await Promise.resolve(
          prisma.message.findFirst({
            where: {
              conversationId: conv.id,
              OR: [
                { externalId: manual.messageId },
                {
                  direction: 'out',
                  body: text,
                  sentAt: { gte: new Date(now.getTime() - 10_000) },
                },
              ],
            },
            orderBy: { sentAt: 'desc' },
          }),
        ).catch(() => null)
      }

      if (!message) {
        message = await prisma.message.create({
          data: {
            conversationId: conv.id,
            direction: 'out',
            body: text,
            externalId: manual?.messageId ?? null,
            sentAt: now,
          },
        })
      }

      await prisma.conversation.update({
        where: { id: conv.id },
        data: { smsPhone: cleanPhone, lastMessageAt: now, lastSenderIsMe: true, unread: false },
      })
    }

    return NextResponse.json(
      {
        ok: true,
        fallbackMode: 'wa_me',
        waMeUrl: smart.waMeUrl,
        message,
      },
      { status: 200 },
    )
  }

  return NextResponse.json(
    { error: `Replies on '${conv.channel}' channel are not yet supported` },
    { status: 501 }
  )
}
