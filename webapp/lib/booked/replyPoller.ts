import { prisma } from '../prisma'
import { Activity } from '../activity'
import { recordInboundEmailReply } from '../conversationSync'
import { safeDecrypt } from '../encryption'
import { recordLeadReply } from '../leadScore'
import { suppressAcrossUsers } from '../suppression'
import { applyTransition, type RunnerRunRecord } from './runner'

export interface ParsedMimeEmail {
  headers: Record<string, string>
  fromEmail: string
  subject: string
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  textBody: string
  strippedBody: string
}

function decodeQuotedPrintable(input: string): string {
  const withoutSoftBreaks = input.replace(/=\r?\n/g, '')
  const bytes: number[] = []
  for (let i = 0; i < withoutSoftBreaks.length; i++) {
    if (
      withoutSoftBreaks[i] === '=' &&
      i + 2 < withoutSoftBreaks.length &&
      /^[0-9A-Fa-f]{2}$/.test(withoutSoftBreaks.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(withoutSoftBreaks.slice(i + 1, i + 3), 16))
      i += 2
    } else {
      bytes.push(withoutSoftBreaks.charCodeAt(i))
    }
  }
  return Buffer.from(bytes).toString('utf8')
}

function decodeBody(rawBody: string, encoding: string | undefined): string {
  const enc = (encoding || '').trim().toLowerCase()
  if (enc === 'base64') {
    try {
      return Buffer.from(rawBody.replace(/\s+/g, ''), 'base64').toString('utf8')
    } catch {
      return rawBody
    }
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintable(rawBody)
  }
  return rawBody
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseHeadersBlock(headerRaw: string): Record<string, string> {
  const unfolded = headerRaw.replace(/\r?\n[ \t]+/g, ' ')
  const headers: Record<string, string> = {}
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim().toLowerCase()
    const val = line.slice(idx + 1).trim()
    headers[key] = headers[key] ? `${headers[key]} ${val}` : val
  }
  return headers
}

function extractBoundary(contentType: string): string | null {
  const m = contentType.match(/boundary=["']?([^"';\s]+)["']?/i)
  return m?.[1] ?? null
}

function extractTextFromEntity(headers: Record<string, string>, bodyRaw: string): string {
  const ctype = (headers['content-type'] || 'text/plain').toLowerCase()
  const boundary = extractBoundary(headers['content-type'] || '')

  if (ctype.includes('multipart/') && boundary) {
    const parts = bodyRaw.split(`--${boundary}`)
    let htmlFallback = ''
    for (const part of parts) {
      const trimmed = part.trim()
      if (!trimmed || trimmed === '--') continue
      const sepMatch = part.match(/\r?\n\r?\n/)
      if (!sepMatch || sepMatch.index === undefined) continue
      const partHeadersRaw = part.slice(0, sepMatch.index)
      const partBodyRaw = part.slice(sepMatch.index + sepMatch[0].length)
      const partHeaders = parseHeadersBlock(partHeadersRaw)
      const partType = (partHeaders['content-type'] || 'text/plain').toLowerCase()

      if (partType.includes('multipart/')) {
        const nested = extractTextFromEntity(partHeaders, partBodyRaw)
        if (nested) return nested
      } else if (partType.includes('text/plain')) {
        const decoded = decodeBody(partBodyRaw, partHeaders['content-transfer-encoding']).trim()
        if (decoded) return decoded
      } else if (partType.includes('text/html') && !htmlFallback) {
        htmlFallback = stripHtmlTags(decodeBody(partBodyRaw, partHeaders['content-transfer-encoding']))
      }
    }
    return htmlFallback
  }

  const decoded = decodeBody(bodyRaw, headers['content-transfer-encoding'])
  if (ctype.includes('text/html')) {
    return stripHtmlTags(decoded)
  }
  return decoded.trim()
}

export function stripQuotedAndSignature(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const kept: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    if (/^On .+ wrote:$/i.test(trimmed)) break
    if (/^On .+ at .+wrote:/i.test(trimmed)) break
    if (/^-{4,}\s*Original Message\s*-{4,}/i.test(trimmed)) break
    if (/^From:\s+.+@.+/.test(trimmed) && i > 0) break
    if (/^--\s*$/.test(line)) break
    if (/^Sent from my (?:iPhone|iPad|Android|Galaxy|Pixel)/i.test(trimmed)) break
    if (/^Get Outlook for /i.test(trimmed)) break
    if (trimmed.startsWith('>')) continue

    kept.push(line)
  }

  return kept.join('\n').trim() || normalized.slice(0, 600).trim()
}

function extractEmailAddr(headerVal: string | undefined): string {
  if (!headerVal) return ''
  const angle = headerVal.match(/<([^>\s]+@[^>\s]+)>/)
  if (angle?.[1]) return angle[1].trim().toLowerCase()
  const bare = headerVal.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  return bare ? bare[0].trim().toLowerCase() : ''
}

function extractMessageIds(val: string | undefined): string[] {
  if (!val) return []
  return val.match(/<[^>]+>/g)?.map((s) => s.trim()) ?? []
}

export function parseRawEmailMessage(rawInput: Buffer | string): ParsedMimeEmail {
  const raw = typeof rawInput === 'string' ? rawInput : rawInput.toString('utf8')
  const sep = raw.match(/\r?\n\r?\n/)
  const headerRaw = sep && sep.index !== undefined ? raw.slice(0, sep.index) : raw
  const bodyRaw = sep && sep.index !== undefined ? raw.slice(sep.index + sep[0].length) : ''
  const headers = parseHeadersBlock(headerRaw)
  const textBody = extractTextFromEntity(headers, bodyRaw)

  return {
    headers,
    fromEmail: extractEmailAddr(headers['from']),
    subject: headers['subject'] || '(no subject)',
    messageId: extractMessageIds(headers['message-id'])[0] ?? null,
    inReplyTo: extractMessageIds(headers['in-reply-to'])[0] ?? null,
    references: extractMessageIds(headers['references']),
    textBody,
    strippedBody: stripQuotedAndSignature(textBody),
  }
}

export type FastPathResult =
  | { kind: 'bounce'; reason: string }
  | { kind: 'out_of_office'; reason: string }
  | { kind: 'not_interested'; reason: string }
  | null

export function detectNonAiFastPath(parsed: Pick<ParsedMimeEmail, 'headers' | 'fromEmail' | 'subject' | 'strippedBody'>): FastPathResult {
  const from = parsed.fromEmail.toLowerCase()
  const ctype = (parsed.headers['content-type'] || '').toLowerCase()
  const subj = parsed.subject.toLowerCase()
  const body = parsed.strippedBody.toLowerCase()

  if (
    /^(?:mailer-daemon|postmaster|mail-daemon|bounces?)(?:[+.@-]|$)/i.test(from) ||
    ctype.includes('delivery-status') ||
    /delivery status notification|undeliverable|address not found|550 5\.1\.1/i.test(`${subj}\n${body}`)
  ) {
    return { kind: 'bounce', reason: 'SMTP bounce / DSN detected' }
  }

  const autoSubmitted = (parsed.headers['auto-submitted'] || '').toLowerCase()
  const precedence = (parsed.headers['precedence'] || '').toLowerCase()
  if (
    (autoSubmitted && autoSubmitted !== 'no') ||
    Boolean(parsed.headers['x-autoreply']) ||
    Boolean(parsed.headers['x-auto-response-suppress']) ||
    /^(?:auto_reply|bulk|junk)$/.test(precedence) ||
    /\b(?:out of office|automatic reply|auto-reply|on vacation|away from my desk)\b/i.test(
      `${subj}\n${body.slice(0, 400)}`,
    )
  ) {
    return { kind: 'out_of_office', reason: 'Auto-reply / OOO header or phrase' }
  }

  if (
    /\b(?:unsubscribe|remove me|take me off|stop emailing|opt out|do not contact|don't email)\b/i.test(
      body,
    )
  ) {
    return { kind: 'not_interested', reason: 'Explicit opt-out / unsubscribe phrase' }
  }

  return null
}

async function findMatchingBookedRun(parsed: ParsedMimeEmail, accountUserId: string): Promise<RunnerRunRecord | null> {
  const candidateIds = [parsed.inReplyTo, ...parsed.references].filter((v): v is string => Boolean(v))

  if (candidateIds.length > 0) {
    const sentMsg = await prisma.emailMessage.findFirst({
      where: {
        userId: accountUserId,
        messageId: { in: candidateIds },
        agentRunId: { not: null },
      },
      orderBy: { sentAt: 'desc' },
      select: { agentRunId: true },
    })

    const runId = sentMsg?.agentRunId
    const byMsgId = runId
      ? await prisma.agentRun.findFirst({
          where: { id: runId, status: { in: ['active', 'paused'] } },
          include: {
            lead: true,
            agent: {
              select: {
                id: true,
                userId: true,
                mode: true,
                emailAccountId: true,
                meetingPageId: true,
                offerBrief: true,
                companyAddress: true,
                timezone: true,
                autoWinDeal: true,
                status: true,
                minScore: true,
                dailyNewLeads: true,
                monthlyBudgetCents: true,
                targetRole: true,
                targetRegion: true,
                targetKeywords: true,
              },
            },
          },
        })
      : await prisma.agentRun.findFirst({
          where: {
            lastMessageId: { in: candidateIds },
            status: { in: ['active', 'paused'] },
            agent: { userId: accountUserId },
          },
          include: {
            lead: true,
            agent: {
              select: {
                id: true,
                userId: true,
                mode: true,
                emailAccountId: true,
                meetingPageId: true,
                offerBrief: true,
                companyAddress: true,
                timezone: true,
                autoWinDeal: true,
                status: true,
                minScore: true,
                dailyNewLeads: true,
                monthlyBudgetCents: true,
                targetRole: true,
                targetRegion: true,
                targetKeywords: true,
              },
            },
          },
        })
    if (byMsgId) return byMsgId as RunnerRunRecord
  }

  if (!parsed.fromEmail) return null

  const fallback = await prisma.agentRun.findFirst({
    where: {
      status: { in: ['active', 'paused'] },
      currentStep: { in: ['waiting_reply', 'handling_objection', 'meeting_proposed', 'booking'] },
      agent: { userId: accountUserId },
      lead: { email: { equals: parsed.fromEmail, mode: 'insensitive' } },
    },
    orderBy: { createdAt: 'desc' },
    include: {
      lead: true,
      agent: {
        select: {
          id: true,
          userId: true,
          mode: true,
          emailAccountId: true,
          meetingPageId: true,
          offerBrief: true,
          companyAddress: true,
          timezone: true,
          autoWinDeal: true,
          status: true,
          minScore: true,
          dailyNewLeads: true,
          monthlyBudgetCents: true,
          targetRole: true,
          targetRegion: true,
          targetKeywords: true,
        },
      },
    },
  })

  return fallback as RunnerRunRecord | null
}

async function handleBookedInboundEmail(parsed: ParsedMimeEmail, run: RunnerRunRecord) {
  const now = new Date()
  if (parsed.messageId) {
    const alreadyRecorded = await prisma.message
      .findFirst({
        where: { externalId: parsed.messageId, conversation: { userId: run.agent.userId } },
        select: { id: true },
      })
      .catch(() => null)
    if (alreadyRecorded) return false
  }

  const fastPath = detectNonAiFastPath(parsed)
  const targetEmailStatus = fastPath?.kind === 'bounce' ? 'bounced' : 'replied'

  await prisma.emailMessage.updateMany({
    where: { agentRunId: run.id, status: { in: ['sent', 'opened'] } },
    data: {
      status: targetEmailStatus,
      repliedAt: now,
    },
  })

  await recordInboundEmailReply(run.agent.userId, {
    fromEmail: parsed.fromEmail || run.lead.email || 'unknown@example.com',
    subject: parsed.subject,
    receivedAt: now,
    externalId: parsed.messageId ?? undefined,
  }).catch(() => null)

  if (fastPath?.kind === 'bounce') {
    if (run.lead.email) await suppressAcrossUsers(run.lead.email.trim().toLowerCase(), run.agent.userId)
    await applyTransition(
      run,
      { type: 'RESEARCH_SKIPPED', reason: fastPath.reason, now },
      { userId: run.agent.userId, leadEmail: run.lead.email },
    )
    return true
  }

  Activity.emailReplied({ userId: run.agent.userId, leadId: run.leadId }).catch(() => {})
  recordLeadReply(run.leadId).catch(() => {})

  // Meeting already booked: a "see you then" / reschedule / OOO note must not restart
  // the sales loop (re-sending the booking link) or close the run (losing verification).
  // Hand it to the human instead.
  if (run.bookingId && run.currentStep === 'meeting_proposed') {
    await prisma.task.create({
      data: {
        userId: run.agent.userId,
        leadId: run.leadId,
        type: 'email',
        title: `${run.lead.firstName} replied after booking a meeting`,
        notes: (parsed.strippedBody || parsed.subject || '').slice(0, 1000),
      },
    })
    await prisma.agentEvent.create({
      data: { agentRunId: run.id, type: 'reply_after_booking', payload: { fastPath: fastPath?.kind ?? null } },
    })
    return true
  }

  if (fastPath?.kind === 'out_of_office') {
    await applyTransition(
      run,
      { type: 'REPLY_CLASSIFIED', label: 'out_of_office', confidence: 1, now },
      { userId: run.agent.userId, leadEmail: run.lead.email },
    )
    return true
  }

  if (fastPath?.kind === 'not_interested') {
    await applyTransition(
      run,
      { type: 'REPLY_CLASSIFIED', label: 'not_interested', confidence: 1, now },
      { userId: run.agent.userId, leadEmail: run.lead.email },
    )
    return true
  }

  await applyTransition(
    run,
    { type: 'REPLY_DETECTED', replyBody: parsed.strippedBody, now },
    { userId: run.agent.userId, leadEmail: run.lead.email },
  )
  return true
}

async function processFetchedMessage(
  msg: { uid: number; source?: Buffer; envelope?: { date?: Date; subject?: string; messageId?: string } },
  account: { id: string; userId: string; email: string },
): Promise<{ kind: 'booked' | 'crm' | 'none' }> {
  if (!msg.source) return { kind: 'none' }
  const parsed = parseRawEmailMessage(msg.source)
  if (!parsed.fromEmail || parsed.fromEmail === account.email.toLowerCase()) {
    return { kind: 'none' }
  }

  const run = await findMatchingBookedRun(parsed, account.userId)
  if (run) {
    const handled = await handleBookedInboundEmail(parsed, run)
    return handled ? { kind: 'booked' } : { kind: 'none' }
  }

  const receivedAt = msg.envelope?.date ?? new Date()
  const matchedCrm = await matchLegacyCrmReply(parsed, account.id, account.userId, receivedAt)
  return matchedCrm ? { kind: 'crm' } : { kind: 'none' }
}

export interface AccountImapPollResult {
  accountId: string
  checked: number
  bookedMatched: number
  crmMatched: number
  error?: string
}

export async function pollRepliesForAccount(account: {
  id: string
  userId: string
  email: string
  imapHost: string | null
  imapPort: number | null
  smtpUser: string | null
  smtpPass: string | null
  imapUidValidity: bigint | null
  imapLastUid: number | null
}): Promise<AccountImapPollResult> {
  if (!account.imapHost || !account.smtpUser || !account.smtpPass) {
    return { accountId: account.id, checked: 0, bookedMatched: 0, crmMatched: 0 }
  }

  const { ImapFlow } = await import('imapflow')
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

  let checked = 0
  let bookedMatched = 0
  let crmMatched = 0

  try {
    await client.connect()
    const lock = await client.getMailboxLock('INBOX')

    try {
      const mailbox = client.mailbox as { uidValidity?: bigint | number } | undefined
      const currentValidity =
        mailbox?.uidValidity !== undefined && mailbox?.uidValidity !== null
          ? BigInt(mailbox.uidValidity)
          : null

      const sameValidity =
        currentValidity !== null &&
        account.imapUidValidity !== null &&
        currentValidity === account.imapUidValidity

      const uidList: number[] = []
      if (sameValidity && account.imapLastUid && account.imapLastUid > 0) {
        const range = `${account.imapLastUid + 1}:*`
        for await (const msg of client.fetch(range, { uid: true, source: true, envelope: true }, { uid: true })) {
          if (msg.uid <= account.imapLastUid) continue
          uidList.push(msg.uid)
          checked++
          const out = await processFetchedMessage(msg, account)
          if (out.kind === 'booked') bookedMatched++
          else if (out.kind === 'crm') crmMatched++
        }
      } else {
        const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
        const searched = await client.search({ since }, { uid: true })
        const recentUids = Array.isArray(searched) ? searched.slice(-100) : []
        if (recentUids.length > 0) {
          for await (const msg of client.fetch(recentUids, { uid: true, source: true, envelope: true }, { uid: true })) {
            uidList.push(msg.uid)
            checked++
            const out = await processFetchedMessage(msg, account)
            if (out.kind === 'booked') bookedMatched++
            else if (out.kind === 'crm') crmMatched++
          }
        }
      }

      const maxUid = uidList.length > 0 ? Math.max(...uidList, account.imapLastUid ?? 0) : account.imapLastUid
      if (currentValidity !== null || maxUid !== null) {
        await prisma.emailAccount.update({
          where: { id: account.id },
          data: {
            ...(currentValidity !== null && { imapUidValidity: currentValidity }),
            ...(maxUid !== null && maxUid !== account.imapLastUid && { imapLastUid: maxUid }),
          },
        })
      }
    } finally {
      lock.release()
    }

    await client.logout()
  } catch (err) {
    return {
      accountId: account.id,
      checked,
      bookedMatched,
      crmMatched,
      error: err instanceof Error ? err.message : String(err),
    }
  }

  return { accountId: account.id, checked, bookedMatched, crmMatched }
}

async function matchLegacyCrmReply(
  parsed: ParsedMimeEmail,
  emailAccountId: string,
  userId: string,
  receivedAt: Date,
): Promise<boolean> {
  const fromEmail = parsed.fromEmail
  if (!fromEmail) return false

  const sentEmail = await prisma.emailMessage.findFirst({
    where: {
      userId,
      emailAccountId,
      to: { equals: fromEmail, mode: 'insensitive' },
      status: { in: ['sent', 'opened'] },
    },
    orderBy: { sentAt: 'desc' },
    select: { id: true, subject: true },
  })
  if (!sentEmail) return false

  await prisma.emailMessage.update({
    where: { id: sentEmail.id },
    data: { status: 'replied', repliedAt: receivedAt },
  })

  let conversationId: string | undefined
  try {
    const r = await recordInboundEmailReply(userId, {
      fromEmail,
      subject: parsed.subject || sentEmail.subject,
      receivedAt,
      externalId: parsed.messageId ?? undefined,
    })
    conversationId = r.conversationId
  } catch (err) {
    console.error('[poll-replies] recordInboundEmailReply failed', err)
  }

  const lead = await prisma.lead
    .findFirst({
      where: { email: { equals: fromEmail, mode: 'insensitive' }, leadList: { userId } },
      select: { id: true },
    })
    .catch(() => null)

  if (lead) {
    Activity.emailReplied({
      userId,
      leadId: lead.id,
      conversationId,
      messageId: sentEmail.id,
    }).catch(() => {})
    recordLeadReply(lead.id).catch(() => {})
  }

  try {
    const userPrefs = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, aiReplyAutoDraft: true },
    })
    if (userPrefs?.aiReplyAutoDraft === 'email' || userPrefs?.aiReplyAutoDraft === 'both') {
      const { generateText } = await import('../ai')
      const subj = parsed.subject || sentEmail.subject
      const replyText = await generateText(
        `You are ${userPrefs.name ?? 'an SDR'} writing a short, friendly email reply. The prospect just replied to your earlier outreach.\n\nSubject of their reply: "${subj}"\n\nDraft a 2-3 sentence reply that acknowledges, adds value, and ends with a clear next step (a question or a calendar nudge). Output ONLY the body text — no subject line.`,
        { userId, maxTokens: 200 },
      )
      await prisma.draftMessage.create({
        data: {
          userId,
          channel: 'email',
          subject: subj?.startsWith('Re:') ? subj : `Re: ${subj}`,
          body: replyText.trim(),
          conversationId: conversationId ?? null,
          leadId: lead?.id ?? null,
          source: 'ai',
          createdByAi: true,
          priority: 5,
          aiPrompt: 'auto-draft on inbound reply',
        },
      })
    }
  } catch (err) {
    console.error('[poll-replies] AI auto-draft failed', err)
  }

  return true
}

export async function pollAllConfiguredImapAccounts(userId?: string): Promise<AccountImapPollResult[]> {
  const accounts = await prisma.emailAccount.findMany({
    where: {
      ...(userId && { userId }),
      imapHost: { not: null },
      smtpUser: { not: null },
      smtpPass: { not: null },
    },
    select: {
      id: true,
      userId: true,
      email: true,
      imapHost: true,
      imapPort: true,
      smtpUser: true,
      smtpPass: true,
      imapUidValidity: true,
      imapLastUid: true,
    },
  })

  const results: AccountImapPollResult[] = []
  for (const account of accounts) {
    results.push(await pollRepliesForAccount(account))
  }
  return results
}
