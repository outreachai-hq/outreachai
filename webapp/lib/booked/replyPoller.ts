import * as Sentry from '@sentry/nextjs'
import { prisma } from '../prisma'
import { safeDecrypt } from '../encryption'
import { recordInboundEmailReply } from '../conversationSync'
import { Activity } from '../activity'
import { recordLeadReply } from '../leadScore'
import { suppressAcrossUsers } from '../suppression'
import { fireWebhook } from '../webhooks'
import {
  checkFastPathReply,
  stripQuotedReplyAndSignature,
} from './classifier'
import { applyTransition, isBookedEnabled } from './runner'

export interface ReplyPollSummary {
  accountsPolled: number
  messagesScanned: number
  repliesMatched: number
  fastPathHandled: number
  bouncesHandled: number
  agentRunsQueued: number
  errors: string[]
}

function normalizeMsgId(id: string | null | undefined): string | null {
  if (!id) return null
  const trimmed = id.trim()
  if (!trimmed) return null
  return trimmed.startsWith('<') ? trimmed : `<${trimmed}>`
}

function extractAgentRunIdFromMessageIds(ids: string[]): string | null {
  for (const id of ids) {
    const m = id.match(/<?run\.([a-z0-9]+)\.[a-f0-9]+@/i)
    if (m?.[1]) return m[1]
  }
  return null
}

function extractBouncedEmail(text: string, failedHeader?: string): string | null {
  if (failedHeader) {
    const m = failedHeader.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)
    if (m) return m[0].toLowerCase()
  }
  const finalRcpt = text.match(/Final-Recipient:\s*rfc822;\s*([^\s\r\n>]+)/i)
  if (finalRcpt?.[1]) return finalRcpt[1].toLowerCase()
  const origRcpt = text.match(/Original-Recipient:\s*rfc822;\s*([^\s\r\n>]+)/i)
  if (origRcpt?.[1]) return origRcpt[1].toLowerCase()
  return null
}

/**
 * Incremental IMAP reply poller for Booked Agent & Unified Inbox (Phase 3.1 + 3.2).
 * Uses `EmailAccount.imapUidValidity` + `imapLastUid` so each tick only downloads
 * newly arrived messages instead of re-scanning 30 days of mail.
 */
export async function pollAccountReplies(accountId: string): Promise<ReplyPollSummary> {
  const summary: ReplyPollSummary = {
    accountsPolled: 0,
    messagesScanned: 0,
    repliesMatched: 0,
    fastPathHandled: 0,
    bouncesHandled: 0,
    agentRunsQueued: 0,
    errors: [],
  }

  const account = await prisma.emailAccount.findUnique({ where: { id: accountId } })
  if (!account || !account.imapHost || !account.smtpUser || !account.smtpPass) {
    return summary
  }

  const { ImapFlow } = await import('imapflow')
  const { simpleParser } = await import('mailparser')

  const client = new ImapFlow({
    host: account.imapHost,
    port: account.imapPort ?? 993,
    secure: (account.imapPort ?? 993) === 993,
    auth: {
      user: account.smtpUser,
      pass: safeDecrypt(account.smtpPass) ?? '',
    },
    logger: false,
  })

  try {
    await client.connect()
    summary.accountsPolled = 1

    const lock = await client.getMailboxLock('INBOX')
    try {
      const mailbox = client.mailbox
      const currentValidity =
        mailbox && typeof mailbox === 'object' && 'uidValidity' in mailbox && mailbox.uidValidity
          ? BigInt(mailbox.uidValidity.toString())
          : null
      const uidNext =
        mailbox && typeof mailbox === 'object' && 'uidNext' in mailbox && typeof mailbox.uidNext === 'number'
          ? mailbox.uidNext
          : null

      const sameValidity =
        currentValidity !== null &&
        account.imapUidValidity !== null &&
        account.imapUidValidity === currentValidity

      // Nothing new since last seen UID
      if (sameValidity && account.imapLastUid !== null && uidNext !== null && uidNext <= account.imapLastUid + 1) {
        return summary
      }

      const fetchRange =
        sameValidity && account.imapLastUid !== null
          ? `${account.imapLastUid + 1}:*`
          : { since: new Date(Date.now() - 14 * 86_400_000) }

      let highestUid = sameValidity && account.imapLastUid !== null ? account.imapLastUid : 0

      for await (const msg of client.fetch(
        fetchRange,
        { uid: true, envelope: true, source: true },
        sameValidity && account.imapLastUid !== null ? { uid: true } : undefined,
      )) {
        if (typeof msg.uid === 'number' && msg.uid > highestUid) {
          highestUid = msg.uid
        }
        // Guard against IMAP `*` returning the last message when no newer UID exists
        if (sameValidity && account.imapLastUid !== null && typeof msg.uid === 'number' && msg.uid <= account.imapLastUid) {
          continue
        }

        summary.messagesScanned++
        if (!msg.source) continue

        const parsed = await simpleParser(msg.source)
        const fromEmail =
          parsed.from?.value?.[0]?.address?.toLowerCase() ??
          msg.envelope?.from?.[0]?.address?.toLowerCase() ??
          ''
        if (!fromEmail || fromEmail === account.email.toLowerCase()) continue

        const subject = parsed.subject ?? msg.envelope?.subject ?? ''
        const rawText = (parsed.text || (typeof parsed.html === 'string' ? parsed.html.replace(/<[^>]+>/g, ' ') : '')).trim()
        const strippedBody = stripQuotedReplyAndSignature(rawText) || rawText.slice(0, 2000)
        const receivedAt = parsed.date ?? msg.envelope?.date ?? new Date()

        const headersMap: Record<string, string | string[] | undefined> = {}
        for (const [k, v] of parsed.headers) {
          if (typeof v === 'string') headersMap[k] = v
          else if (Array.isArray(v)) headersMap[k] = v.map(String)
          else if (v && typeof v === 'object' && 'text' in v) headersMap[k] = String((v as { text: unknown }).text)
        }

        const refList: string[] = []
        if (parsed.inReplyTo) {
          const n = normalizeMsgId(parsed.inReplyTo)
          if (n) refList.push(n)
        }
        if (parsed.references) {
          const refs = Array.isArray(parsed.references) ? parsed.references : [parsed.references]
          for (const r of refs) {
            const n = normalizeMsgId(r)
            if (n) refList.push(n)
          }
        }
        // Also scan raw text for embedded `<run.{id}.{hex}@...>` in DSN bounce payloads
        for (const m of rawText.matchAll(/<run\.[a-z0-9]+\.[a-f0-9]+@[^>]+>/gi)) {
          refList.push(m[0])
        }

        const fast = checkFastPathReply({
          fromEmail,
          subject,
          body: rawText,
          headers: headersMap,
        })

        // ── Fast Path 1: Bounce / Mailer-Daemon ──────────────────────────────
        if (fast.fastPath && fast.kind === 'bounce') {
          summary.fastPathHandled++
          summary.bouncesHandled++

          const bouncedAddr = extractBouncedEmail(
            rawText,
            typeof headersMap['x-failed-recipients'] === 'string'
              ? headersMap['x-failed-recipients']
              : undefined,
          )
          if (bouncedAddr) {
            await suppressAcrossUsers(bouncedAddr)
          }

          const matchedMsg =
            refList.length > 0
              ? await prisma.emailMessage.findFirst({
                  where: { userId: account.userId, messageId: { in: refList } },
                })
              : bouncedAddr
              ? await prisma.emailMessage.findFirst({
                  where: { userId: account.userId, to: bouncedAddr },
                  orderBy: { sentAt: 'desc' },
                })
              : null

          if (matchedMsg) {
            await prisma.emailMessage.update({
              where: { id: matchedMsg.id },
              data: { status: 'bounced' },
            })
            await suppressAcrossUsers(matchedMsg.to)
          }

          const bounceRunId = matchedMsg?.agentRunId ?? extractAgentRunIdFromMessageIds(refList)
          if (bounceRunId) {
            await prisma.agentRun.updateMany({
              where: { id: bounceRunId, status: { in: ['active', 'paused'] } },
              data: {
                status: 'completed',
                currentStep: 'closed',
                nextActionAt: null,
                completedAt: new Date(),
                error: 'Email bounced',
              },
            })
            await prisma.agentEvent.create({
              data: {
                agentRunId: bounceRunId,
                type: 'email_bounced',
                payload: { bouncedAddr: bouncedAddr ?? matchedMsg?.to ?? null },
              },
            }).catch(() => {})
          }
          continue
        }

        // ── Correlate inbound reply to sent EmailMessage / AgentRun ──────────
        let matchedEmail =
          refList.length > 0
            ? await prisma.emailMessage.findFirst({
                where: { userId: account.userId, messageId: { in: refList } },
                orderBy: { sentAt: 'desc' },
              })
            : null

        if (!matchedEmail) {
          matchedEmail = await prisma.emailMessage.findFirst({
            where: {
              userId: account.userId,
              emailAccountId: account.id,
              to: { equals: fromEmail, mode: 'insensitive' },
            },
            orderBy: { sentAt: 'desc' },
          })
        }

        if (!matchedEmail) continue
        summary.repliesMatched++

        if (matchedEmail.status !== 'replied') {
          await prisma.emailMessage.update({
            where: { id: matchedEmail.id },
            data: { status: 'replied', repliedAt: receivedAt },
          })
        }

        // Record in Unified Inbox Conversation/Message
        let conversationId: string | undefined
        try {
          const conv = await recordInboundEmailReply(account.userId, {
            fromEmail,
            subject: subject || matchedEmail.subject,
            body: strippedBody,
            receivedAt,
            externalId: parsed.messageId ?? msg.envelope?.messageId ?? String(msg.uid),
          })
          conversationId = conv.conversationId
        } catch (err) {
          console.error('[replyPoller] recordInboundEmailReply error:', err)
        }

        const lead = await prisma.lead.findFirst({
          where: { email: { equals: fromEmail, mode: 'insensitive' }, leadList: { userId: account.userId } },
          select: { id: true },
        })
        if (lead) {
          Activity.emailReplied({
            userId: account.userId,
            leadId: lead.id,
            conversationId,
            messageId: matchedEmail.id,
          }).catch(() => {})
          recordLeadReply(lead.id).catch(() => {})
        }

        fireWebhook(account.userId, 'email.replied', {
          email: fromEmail,
          subject: subject || matchedEmail.subject,
          messageId: matchedEmail.id,
          repliedAt: receivedAt.toISOString(),
        })

        // Find associated AgentRun (by messageId header, EmailMessage.agentRunId, or Lead)
        const headerRunId = extractAgentRunIdFromMessageIds(refList)
        const targetRunId = matchedEmail.agentRunId ?? headerRunId
        const agentRun = targetRunId
          ? await prisma.agentRun.findUnique({ where: { id: targetRunId } })
          : lead
          ? await prisma.agentRun.findFirst({
              where: {
                leadId: lead.id,
                agent: { userId: account.userId },
                status: { in: ['active', 'paused'] },
              },
              orderBy: { createdAt: 'desc' },
            })
          : null

        if (!agentRun || ['completed', 'failed'].includes(agentRun.status)) {
          continue
        }

        // ── Fast Path 2 & 3: OOO or Unsubscribe — zero AI calls, zero charge ─
        if (fast.fastPath && (fast.kind === 'out_of_office' || fast.kind === 'unsubscribe')) {
          summary.fastPathHandled++
          if (fast.kind === 'unsubscribe') {
            await suppressAcrossUsers(fromEmail)
          }
          await prisma.agentRun.update({
            where: { id: agentRun.id },
            data: {
              replyBody: strippedBody,
              replyConfidence: 1.0,
              replyReason: fast.reason,
            },
          })
          await applyTransition(
            { ...agentRun, replyBody: strippedBody },
            {
              type: 'REPLY_CLASSIFIED',
              label: fast.label,
              confidence: 1.0,
              now: new Date(),
            },
            { userId: account.userId, leadEmail: fromEmail },
          )
          continue
        }

        // ── Standard Prospect Reply -> queue for Classifier v2 on next/current tick ─
        await applyTransition(
          agentRun,
          {
            type: 'REPLY_DETECTED',
            replyBody: strippedBody,
            now: new Date(),
          },
          { userId: account.userId, leadEmail: fromEmail },
        )
        summary.agentRunsQueued++
      }

      if (highestUid > 0 || currentValidity !== null) {
        await prisma.emailAccount.update({
          where: { id: account.id },
          data: {
            ...(currentValidity !== null && { imapUidValidity: currentValidity }),
            ...(highestUid > 0 && { imapLastUid: highestUid }),
          },
        })
      }
    } finally {
      lock.release()
    }
    await client.logout().catch(() => {})
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    summary.errors.push(`${account.email}: ${msg}`)
    Sentry.captureException(err)
  }

  return summary
}

export async function pollAllBookedReplies(deadlineMs = Date.now() + 45_000): Promise<ReplyPollSummary> {
  const aggregate: ReplyPollSummary = {
    accountsPolled: 0,
    messagesScanned: 0,
    repliesMatched: 0,
    fastPathHandled: 0,
    bouncesHandled: 0,
    agentRunsQueued: 0,
    errors: [],
  }

  if (!isBookedEnabled()) return aggregate

  const accounts = await prisma.emailAccount.findMany({
    where: {
      imapHost: { not: null },
      smtpUser: { not: null },
      smtpPass: { not: null },
    },
    select: { id: true },
  })

  for (const acc of accounts) {
    if (Date.now() >= deadlineMs) break
    const res = await pollAccountReplies(acc.id)
    aggregate.accountsPolled += res.accountsPolled
    aggregate.messagesScanned += res.messagesScanned
    aggregate.repliesMatched += res.repliesMatched
    aggregate.fastPathHandled += res.fastPathHandled
    aggregate.bouncesHandled += res.bouncesHandled
    aggregate.agentRunsQueued += res.agentRunsQueued
    aggregate.errors.push(...res.errors)
  }

  return aggregate
}
