import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { buildFallbackColdDraft, generateSafeColdDraft } from '@/lib/booked/drafter'
import { sendAgentEmailForRun } from '@/lib/booked/runner'
import { ensureUserMeetingUrl, extractLinkedInProfileId } from '@/lib/linkedinAutoReply'

/**
 * POST /api/booked/blast
 * 1-Click Direct Multi-Channel Sender for Booked Agent runs:
 * - Sends personalized cold emails immediately via the user's connected EmailAccount (bypassing send-window deferrals)
 * - Syncs sent email threads to Unified Inbox + advances runs to `waiting_reply`
 * - Returns `linkedinLeadIds` so the client launches 1-Click LinkedIn Auto-DM simultaneously
 */
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const channels: 'both' | 'email' | 'linkedin' =
    body?.channels === 'email' || body?.channels === 'linkedin' ? body.channels : 'both'
  const runIds = Array.isArray(body?.runIds)
    ? body.runIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : []

  const runs = await prisma.agentRun.findMany({
    where: {
      agent: { userId },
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

  let emailsSent = 0
  let emailsFailed = 0
  let emailNeedsSetup = false
  const emailErrors: string[] = []
  const linkedinLeadIds: string[] = []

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

  // 2. Direct Email Sending via user's connected EmailAccount
  if (channels === 'both' || channels === 'email') {
    const emailAccountCount = await prisma.emailAccount.count({ where: { userId } })
    if (emailAccountCount === 0) {
      emailNeedsSetup = true
    } else {
      const now = new Date()
      for (const r of runs) {
        const toEmail = r.lead.email?.trim()
        if (!toEmail) continue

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

        // Include user's meeting link naturally if not already present
        if (meeting.url && !emailBody.includes('/meet/')) {
          emailBody = `${emailBody}\n\nP.S. You can also grab a quick 15-min slot directly here: ${meeting.url}`
        }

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

            await prisma.agentRun.update({
              where: { id: r.id },
              data: {
                status: 'active',
                currentStep: 'waiting_reply',
                emailSubject: subject,
                emailBody,
                lastMessageId: sendRes.messageId,
                error: null,
              },
            })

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

            // Mirror outbound thread into Unified Inbox
            const fullName = `${r.lead.firstName} ${r.lead.lastName ?? ''}`.trim() || toEmail
            const threadKey = toEmail.toLowerCase()
            const conv = await prisma.conversation.upsert({
              where: {
                userId_channel_emailThreadKey: {
                  userId,
                  channel: 'email',
                  emailThreadKey: threadKey,
                },
              },
              update: {
                participantName: fullName,
                participantEmail: toEmail,
                subject,
                leadId: r.lead.id,
                lastSenderIsMe: true,
                unread: false,
                lastMessageAt: now,
                syncedAt: now,
              },
              create: {
                userId,
                channel: 'email',
                emailThreadKey: threadKey,
                participantName: fullName,
                participantEmail: toEmail,
                subject,
                leadId: r.lead.id,
                lastSenderIsMe: true,
                unread: false,
                lastMessageAt: now,
                syncedAt: now,
              },
              select: { id: true },
            })

            await prisma.message
              .create({
                data: {
                  conversationId: conv.id,
                  direction: 'out',
                  body: emailBody,
                  externalId: sendRes.messageId,
                  sentAt: now,
                },
              })
              .catch(() => {})
          } else {
            emailsFailed++
            emailErrors.push(`${toEmail}: skipped/rate-limited`)
          }
        } catch (err) {
          emailsFailed++
          emailErrors.push(
            `${toEmail}: ${err instanceof Error ? err.message : 'SMTP send failed'}`,
          )
        }
      }
    }
  }

  return NextResponse.json({
    ok: true,
    emailsSent,
    emailsFailed,
    emailNeedsSetup,
    emailErrors: emailErrors.slice(0, 5),
    linkedinLeadIds,
    meetingUrl: meeting.url,
  })
}
