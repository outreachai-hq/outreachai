// Bulk Mail: one BulkEmailJob per uploaded contact file, drained one email at a
// time. Two drivers share it — the open browser tab (POST /api/bulk-email/tick)
// and the cron (/api/cron/bulk-email). Double-sends are prevented by claiming
// each recipient (pending → sending) and each job's send slot (lastSentAt CAS).

import { prisma } from '@/lib/prisma'
import { applyVars } from '@/lib/sequenceRunner'
import { sendViaAccount } from '@/lib/email/transport'
import { buildTrackedHtml, unsubscribeUrl } from '@/lib/email/trackingHtml'

export const MAX_BULK_EMAIL_RECIPIENTS = 1000
const MAX_SUBJECT = 300
const MAX_BODY = 20_000
const STUCK_AFTER_MS = 10 * 60_000
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/
// Failures that will repeat for every recipient: stop instead of burning the list.
const ACCOUNT_FAILURE_RE = /auth|credential|password|login|535|534|530|EAUTH|not configured|quota|daily.*limit|rate limit/i

export class BulkEmailError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export interface BulkEmailRecipientInput {
  email: string
  firstName?: string | null
  lastName?: string | null
  company?: string | null
}

function clean(v: unknown, max = 100): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t ? t.slice(0, max) : null
}

function accountReady(account: { provider: string; smtpHost: string | null; smtpUser: string | null; smtpPass: string | null }) {
  const usesApiTransport = ['ses', 'sendgrid', 'resend'].includes(account.provider)
  return usesApiTransport || Boolean(account.smtpHost && account.smtpUser && account.smtpPass)
}

export async function createBulkEmailJob(input: {
  userId: string
  emailAccountId: string
  name?: string
  subject: string
  body: string
  recipients: BulkEmailRecipientInput[]
}) {
  const subject = typeof input.subject === 'string' ? input.subject.trim() : ''
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  if (!subject) throw new BulkEmailError('Please add a subject line.')
  if (!body) throw new BulkEmailError('Please write your message.')
  if (subject.length > MAX_SUBJECT) throw new BulkEmailError(`Subject is too long (max ${MAX_SUBJECT} characters).`)
  if (body.length > MAX_BODY) throw new BulkEmailError('Message is too long.')
  if (!Array.isArray(input.recipients)) throw new BulkEmailError('No recipients were provided.')

  const account = await prisma.emailAccount.findFirst({
    where: { id: input.emailAccountId, userId: input.userId },
  })
  if (!account) throw new BulkEmailError('Choose an email account to send from.', 404)
  if (!accountReady(account)) {
    throw new BulkEmailError('This email account is not fully set up. Finish it in Settings → Email.')
  }

  const unsubRows = await prisma.unsubscribe.findMany({
    where: { userId: input.userId },
    select: { email: true },
  })
  const unsubscribed = new Set((unsubRows ?? []).map((u) => u.email.toLowerCase()))

  const seen = new Set<string>()
  const rows: Array<{ email: string; firstName: string | null; lastName: string | null; company: string | null }> = []
  let skipped = 0
  for (const r of input.recipients) {
    const email = typeof r?.email === 'string' ? r.email.trim().toLowerCase() : ''
    if (!EMAIL_RE.test(email) || seen.has(email) || unsubscribed.has(email)) {
      skipped++
      continue
    }
    seen.add(email)
    rows.push({ email, firstName: clean(r.firstName), lastName: clean(r.lastName), company: clean(r.company) })
  }

  if (rows.length === 0) {
    throw new BulkEmailError('No valid email addresses found (or they have all unsubscribed).')
  }
  if (rows.length > MAX_BULK_EMAIL_RECIPIENTS) {
    throw new BulkEmailError(
      `You can send to up to ${MAX_BULK_EMAIL_RECIPIENTS} emails at a time. Split your file and send the rest after.`,
    )
  }

  const name = clean(input.name, 120) ?? `Bulk email · ${new Date().toLocaleDateString('en-IN')}`

  return prisma.$transaction(async (tx) => {
    const job = await tx.bulkEmailJob.create({
      data: {
        userId: input.userId,
        emailAccountId: account.id,
        name,
        subject,
        body,
        totalCount: rows.length,
        skippedCount: skipped,
      },
    })
    await tx.bulkEmailRecipient.createMany({
      data: rows.map((r) => ({ ...r, jobId: job.id })),
    })
    return job
  })
}

export async function listBulkEmailJobs(userId: string) {
  return prisma.bulkEmailJob.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: {
      id: true,
      name: true,
      subject: true,
      status: true,
      lastError: true,
      totalCount: true,
      sentCount: true,
      failedCount: true,
      skippedCount: true,
      createdAt: true,
      recipients: {
        where: { status: 'failed' },
        take: 5,
        select: { email: true, error: true },
      },
    },
  })
}

export async function updateBulkEmailJobStatus(userId: string, id: string, action: 'pause' | 'resume') {
  const job = await prisma.bulkEmailJob.findFirst({ where: { id, userId } })
  if (!job) throw new BulkEmailError('Bulk send not found.', 404)
  if (job.status === 'completed') return job
  return prisma.bulkEmailJob.update({
    where: { id: job.id },
    data: action === 'pause' ? { status: 'paused' } : { status: 'sending', lastError: null },
  })
}

export async function deleteBulkEmailJob(userId: string, id: string) {
  const res = await prisma.bulkEmailJob.deleteMany({ where: { id, userId } })
  if (res.count === 0) throw new BulkEmailError('Bulk send not found.', 404)
  return { deleted: true }
}

type JobRow = {
  id: string
  userId: string
  emailAccountId: string
  subject: string
  body: string
}

async function finishIfDrained(jobId: string) {
  const open = await prisma.bulkEmailRecipient.count({
    where: { jobId, status: { in: ['pending', 'sending'] } },
  })
  if (open === 0) {
    await prisma.bulkEmailJob.updateMany({
      where: { id: jobId, status: 'sending' },
      data: { status: 'completed' },
    })
  }
}

/** Sends the job's next pending recipient. */
async function sendNext(job: JobRow): Promise<'sent' | 'failed' | 'skipped' | 'idle'> {
  const next = await prisma.bulkEmailRecipient.findFirst({
    where: { jobId: job.id, status: 'pending' },
    orderBy: { id: 'asc' },
  })
  if (!next) {
    await finishIfDrained(job.id)
    return 'idle'
  }
  const claimed = await prisma.bulkEmailRecipient.updateMany({
    where: { id: next.id, status: 'pending' },
    data: { status: 'sending' },
  })
  if (claimed.count === 0) return 'idle'

  const unsub = await prisma.unsubscribe.findFirst({
    where: { userId: job.userId, email: { equals: next.email, mode: 'insensitive' } },
    select: { id: true },
  })
  if (unsub) {
    await prisma.$transaction([
      prisma.bulkEmailRecipient.update({ where: { id: next.id }, data: { status: 'skipped', error: 'Unsubscribed' } }),
      prisma.bulkEmailJob.update({ where: { id: job.id }, data: { skippedCount: { increment: 1 } } }),
    ])
    return 'skipped'
  }

  const account = await prisma.emailAccount.findFirst({
    where: { id: job.emailAccountId, userId: job.userId },
  })
  if (!account || !accountReady(account)) {
    const reason = account ? 'Your email account is not fully set up.' : 'The email account used for this send was removed.'
    await prisma.$transaction([
      prisma.bulkEmailRecipient.update({ where: { id: next.id }, data: { status: 'pending' } }),
      prisma.bulkEmailJob.update({ where: { id: job.id }, data: { status: 'paused', lastError: reason } }),
    ])
    return 'idle'
  }

  const vars = {
    firstName: next.firstName || 'there',
    lastName: next.lastName ?? '',
    company: next.company || 'your team',
  }
  const subject = applyVars(job.subject, vars)
  const body = applyVars(job.body, vars)

  const msg = await prisma.emailMessage.create({
    data: { userId: job.userId, emailAccountId: account.id, to: next.email, subject, body, status: 'sent' },
  })
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''

  try {
    await sendViaAccount(account, {
      to: next.email,
      subject,
      text: appUrl ? `${body}\n\n—\nUnsubscribe: ${unsubscribeUrl(msg.trackingId, appUrl)}` : body,
      html: appUrl
        ? buildTrackedHtml(body, msg.trackingId, appUrl, { unsubscribeLink: true })
        : body.replace(/\n/g, '<br>'),
      listUnsubscribeUrl: appUrl ? unsubscribeUrl(msg.trackingId, appUrl) : undefined,
    })
  } catch (err) {
    await prisma.emailMessage.delete({ where: { id: msg.id } }).catch(() => {})
    const reason = (err instanceof Error ? err.message : String(err)).slice(0, 500)
    const accountProblem = ACCOUNT_FAILURE_RE.test(reason)
    await prisma.$transaction([
      // An account-level failure says nothing about this address: retry it after resume.
      prisma.bulkEmailRecipient.update({
        where: { id: next.id },
        data: accountProblem ? { status: 'pending' } : { status: 'failed', error: reason },
      }),
      prisma.bulkEmailJob.update({
        where: { id: job.id },
        data: accountProblem
          ? { status: 'paused', lastError: `Sending stopped: ${reason}` }
          : { failedCount: { increment: 1 } },
      }),
    ])
    if (!accountProblem) await finishIfDrained(job.id)
    return 'failed'
  }

  await prisma.$transaction([
    prisma.bulkEmailRecipient.update({
      where: { id: next.id },
      data: { status: 'sent', sentAt: new Date(), emailMessageId: msg.id, error: null },
    }),
    prisma.bulkEmailJob.update({ where: { id: job.id }, data: { sentCount: { increment: 1 } } }),
  ])
  await finishIfDrained(job.id)
  return 'sent'
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sends due emails until the time budget runs out. Each job sends at most one
 * email per `gapSeconds`, however many tabs or crons are draining it.
 */
export async function processBulkEmail(opts: { userId?: string; budgetMs: number; maxSends?: number }) {
  const deadline = Date.now() + opts.budgetMs
  const maxSends = opts.maxSends ?? 200
  const result = { sent: 0, failed: 0, skipped: 0 }

  // A send that crashed mid-flight may or may not have gone out: never resend it.
  await prisma.bulkEmailRecipient.updateMany({
    where: {
      status: 'sending',
      updatedAt: { lt: new Date(Date.now() - STUCK_AFTER_MS) },
      ...(opts.userId ? { job: { userId: opts.userId } } : {}),
    },
    data: { status: 'failed', error: 'Interrupted while sending — not retried to avoid a duplicate' },
  })

  while (Date.now() < deadline && result.sent + result.failed + result.skipped < maxSends) {
    const jobs = await prisma.bulkEmailJob.findMany({
      where: { status: 'sending', ...(opts.userId ? { userId: opts.userId } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 20,
      select: { id: true, userId: true, emailAccountId: true, subject: true, body: true, gapSeconds: true, lastSentAt: true },
    })
    if (jobs.length === 0) break

    let progressed = false
    let waitMs = Infinity
    for (const job of jobs) {
      if (Date.now() >= deadline) break
      const readyAt = (job.lastSentAt?.getTime() ?? 0) + job.gapSeconds * 1000
      if (readyAt > Date.now()) {
        waitMs = Math.min(waitMs, readyAt - Date.now())
        continue
      }
      const slot = await prisma.bulkEmailJob.updateMany({
        where: { id: job.id, status: 'sending', lastSentAt: job.lastSentAt },
        data: { lastSentAt: new Date() },
      })
      if (slot.count === 0) continue

      const outcome = await sendNext(job)
      if (outcome !== 'idle') {
        result[outcome]++
        progressed = true
      }
    }

    if (!progressed) {
      if (waitMs === Infinity || Date.now() + waitMs >= deadline) break
      await sleep(waitMs)
    }
  }

  return result
}
