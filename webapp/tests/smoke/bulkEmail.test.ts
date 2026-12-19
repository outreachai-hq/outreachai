import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { GET, POST } from '@/app/api/bulk-email/route'
import { PATCH, DELETE } from '@/app/api/bulk-email/[id]/route'
import { GET as CRON } from '@/app/api/cron/bulk-email/route'
import { processBulkEmail, MAX_BULK_EMAIL_RECIPIENTS } from '@/lib/bulkEmail'
import { sendViaAccount } from '@/lib/email/transport'

vi.mock('@/lib/email/transport', () => ({ sendViaAccount: vi.fn().mockResolvedValue({}) }))

const USER = 'user_test_123'
const account = {
  id: 'acc_1', userId: USER, provider: 'smtp', name: 'Me', email: 'me@x.com',
  smtpHost: 'smtp.x.com', smtpUser: 'me', smtpPass: 'secret',
}

function req(url: string, method: string, body?: object) {
  return new NextRequest(`http://localhost:3000${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(prisma.$transaction).mockImplementation(((arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: typeof prisma) => unknown)(prisma) : Promise.all(arg as unknown[])) as never)
  vi.mocked(prisma.unsubscribe.findMany).mockResolvedValue([])
})

describe('POST /api/bulk-email', () => {
  const valid = { emailAccountId: 'acc_1', subject: 'Hi {{firstName}}', body: 'Hello', recipients: [{ email: 'a@x.com' }] }

  it('returns 401 when not signed in', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    const res = await POST(req('/api/bulk-email', 'POST', valid))
    expect(res.status).toBe(401)
  })

  it('requires a subject and message', async () => {
    const res = await POST(req('/api/bulk-email', 'POST', { ...valid, subject: '  ' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/subject/i)
  })

  it('returns 404 for an email account the user does not own', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(null)
    const res = await POST(req('/api/bulk-email', 'POST', valid))
    expect(res.status).toBe(404)
    expect(prisma.emailAccount.findFirst).toHaveBeenCalledWith({ where: { id: 'acc_1', userId: USER } })
  })

  it('dedupes, lowercases, and drops invalid and unsubscribed addresses', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(account as never)
    vi.mocked(prisma.unsubscribe.findMany).mockResolvedValueOnce([{ email: 'Gone@x.com' }] as never)
    vi.mocked(prisma.bulkEmailJob.create).mockResolvedValueOnce({ id: 'job_1', totalCount: 2 } as never)

    const res = await POST(req('/api/bulk-email', 'POST', {
      ...valid,
      recipients: [
        { email: 'A@x.com', firstName: 'Ann' },
        { email: 'a@x.com' },
        { email: 'not-an-email' },
        { email: 'gone@x.com' },
        { email: 'b@x.com', company: 'Beta' },
      ],
    }))
    expect(res.status).toBe(201)
    expect(vi.mocked(prisma.bulkEmailJob.create).mock.calls[0][0].data).toMatchObject({
      userId: USER, totalCount: 2, skippedCount: 3, subject: 'Hi {{firstName}}',
    })
    const rows = vi.mocked(prisma.bulkEmailRecipient.createMany).mock.calls[0][0]!.data as Array<{ email: string }>
    expect(rows.map((r) => r.email)).toEqual(['a@x.com', 'b@x.com'])
  })

  it('rejects a send with no valid addresses', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(account as never)
    const res = await POST(req('/api/bulk-email', 'POST', { ...valid, recipients: [{ email: 'nope' }] }))
    expect(res.status).toBe(400)
    expect(prisma.bulkEmailJob.create).not.toHaveBeenCalled()
  })

  it(`caps a single send at ${MAX_BULK_EMAIL_RECIPIENTS} addresses`, async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(account as never)
    const recipients = Array.from({ length: MAX_BULK_EMAIL_RECIPIENTS + 1 }, (_, i) => ({ email: `u${i}@x.com` }))
    const res = await POST(req('/api/bulk-email', 'POST', { ...valid, recipients }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/up to 1000/)
  })

  it('refuses an SMTP account with no credentials', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce({ ...account, smtpPass: null } as never)
    const res = await POST(req('/api/bulk-email', 'POST', valid))
    expect(res.status).toBe(400)
  })
})

describe('GET /api/bulk-email', () => {
  it('lists only the signed-in user’s jobs', async () => {
    vi.mocked(prisma.bulkEmailJob.findMany).mockResolvedValueOnce([{ id: 'job_1' }] as never)
    const res = await GET(req('/api/bulk-email', 'GET'))
    expect(res.status).toBe(200)
    expect((await res.json()).jobs).toHaveLength(1)
    expect(vi.mocked(prisma.bulkEmailJob.findMany).mock.calls[0][0]!.where).toEqual({ userId: USER })
  })

  it('returns 401 when not signed in', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await GET(req('/api/bulk-email', 'GET'))).status).toBe(401)
  })
})

describe('PATCH / DELETE /api/bulk-email/[id]', () => {
  it('rejects unknown actions', async () => {
    const res = await PATCH(req('/api/bulk-email/job_1', 'PATCH', { action: 'explode' }), ctx('job_1'))
    expect(res.status).toBe(400)
  })

  it('returns 404 for another user’s job', async () => {
    vi.mocked(prisma.bulkEmailJob.findFirst).mockResolvedValueOnce(null)
    const res = await PATCH(req('/api/bulk-email/job_1', 'PATCH', { action: 'pause' }), ctx('job_1'))
    expect(res.status).toBe(404)
    expect(prisma.bulkEmailJob.findFirst).toHaveBeenCalledWith({ where: { id: 'job_1', userId: USER } })
  })

  it('resume clears the last error', async () => {
    vi.mocked(prisma.bulkEmailJob.findFirst).mockResolvedValueOnce({ id: 'job_1', status: 'paused' } as never)
    vi.mocked(prisma.bulkEmailJob.update).mockResolvedValueOnce({ id: 'job_1', status: 'sending' } as never)
    const res = await PATCH(req('/api/bulk-email/job_1', 'PATCH', { action: 'resume' }), ctx('job_1'))
    expect(res.status).toBe(200)
    expect(prisma.bulkEmailJob.update).toHaveBeenCalledWith({ where: { id: 'job_1' }, data: { status: 'sending', lastError: null } })
  })

  it('delete is scoped to the user and 404s when nothing matched', async () => {
    vi.mocked(prisma.bulkEmailJob.deleteMany).mockResolvedValueOnce({ count: 0 })
    const res = await DELETE(req('/api/bulk-email/job_1', 'DELETE'), ctx('job_1'))
    expect(res.status).toBe(404)
    expect(prisma.bulkEmailJob.deleteMany).toHaveBeenCalledWith({ where: { id: 'job_1', userId: USER } })
  })
})

describe('processBulkEmail', () => {
  const job = { id: 'job_1', userId: USER, emailAccountId: 'acc_1', subject: 'Hi {{firstName}}', body: 'Hello {{firstName}} at {{company}}', gapSeconds: 5, lastSentAt: null }
  const recipient = { id: 'rec_1', jobId: 'job_1', email: 'a@x.com', firstName: null, lastName: null, company: 'Acme' }

  function arrangeOneDue() {
    vi.mocked(prisma.bulkEmailJob.findMany).mockResolvedValueOnce([job] as never)
    vi.mocked(prisma.bulkEmailJob.updateMany).mockResolvedValueOnce({ count: 1 }) // send slot
    vi.mocked(prisma.bulkEmailRecipient.findFirst).mockResolvedValueOnce(recipient as never)
    vi.mocked(prisma.bulkEmailRecipient.updateMany)
      .mockResolvedValueOnce({ count: 0 }) // stuck recovery
      .mockResolvedValueOnce({ count: 1 }) // claim
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(account as never)
    vi.mocked(prisma.emailMessage.create).mockResolvedValueOnce({ id: 'msg_1', trackingId: 'trk_1' } as never)
    vi.mocked(prisma.emailMessage.delete).mockResolvedValueOnce({} as never)
  }

  it('sends a personalised email with an unsubscribe link and marks it sent', async () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://app.test'
    arrangeOneDue()
    const result = await processBulkEmail({ budgetMs: 5_000 })

    expect(result).toEqual({ sent: 1, failed: 0, skipped: 0 })
    const opts = vi.mocked(sendViaAccount).mock.calls[0][1]
    expect(opts.subject).toBe('Hi there')
    expect(opts.text).toContain('Hello there at Acme')
    expect(opts.listUnsubscribeUrl).toBe('https://app.test/api/email/unsubscribe?id=trk_1')
    expect(opts.html).toContain('Unsubscribe')
    expect(prisma.bulkEmailRecipient.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'rec_1' },
      data: expect.objectContaining({ status: 'sent', emailMessageId: 'msg_1' }),
    }))
  })

  it('does not send when another worker already took the send slot', async () => {
    vi.mocked(prisma.bulkEmailJob.findMany).mockResolvedValueOnce([job] as never)
    vi.mocked(prisma.bulkEmailJob.updateMany).mockResolvedValueOnce({ count: 0 })
    const result = await processBulkEmail({ budgetMs: 5_000 })
    expect(result.sent).toBe(0)
    expect(sendViaAccount).not.toHaveBeenCalled()
  })

  it('pauses the job and re-queues the address on a login failure', async () => {
    arrangeOneDue()
    vi.mocked(sendViaAccount).mockRejectedValueOnce(new Error('535 Authentication failed'))
    const result = await processBulkEmail({ budgetMs: 5_000 })

    expect(result.failed).toBe(1)
    expect(prisma.emailMessage.delete).toHaveBeenCalledWith({ where: { id: 'msg_1' } })
    expect(prisma.bulkEmailRecipient.update).toHaveBeenCalledWith({ where: { id: 'rec_1' }, data: { status: 'pending' } })
    expect(prisma.bulkEmailJob.update).toHaveBeenCalledWith({
      where: { id: 'job_1' },
      data: { status: 'paused', lastError: expect.stringContaining('535') },
    })
  })

  it('marks only that address failed on a recipient error', async () => {
    arrangeOneDue()
    vi.mocked(sendViaAccount).mockRejectedValueOnce(new Error('550 mailbox unavailable'))
    await processBulkEmail({ budgetMs: 5_000 })
    expect(prisma.bulkEmailRecipient.update).toHaveBeenCalledWith({
      where: { id: 'rec_1' },
      data: { status: 'failed', error: '550 mailbox unavailable' },
    })
    expect(prisma.bulkEmailJob.update).toHaveBeenCalledWith({ where: { id: 'job_1' }, data: { failedCount: { increment: 1 } } })
  })

  it('skips an address that unsubscribed after the job was created', async () => {
    arrangeOneDue()
    vi.mocked(prisma.unsubscribe.findFirst).mockResolvedValueOnce({ id: 'u1' } as never)
    const result = await processBulkEmail({ budgetMs: 5_000 })
    expect(result.skipped).toBe(1)
    expect(sendViaAccount).not.toHaveBeenCalled()
  })

  it('completes the job once no recipients are left', async () => {
    vi.mocked(prisma.bulkEmailJob.findMany).mockResolvedValueOnce([job] as never)
    vi.mocked(prisma.bulkEmailJob.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(prisma.bulkEmailRecipient.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.bulkEmailRecipient.count).mockResolvedValueOnce(0)
    await processBulkEmail({ budgetMs: 5_000 })
    expect(prisma.bulkEmailJob.updateMany).toHaveBeenLastCalledWith({
      where: { id: 'job_1', status: 'sending' },
      data: { status: 'completed' },
    })
  })
})

describe('GET /api/cron/bulk-email', () => {
  it('rejects a wrong cron secret', async () => {
    process.env.CRON_SECRET = 'right'
    const res = await CRON(new NextRequest('http://localhost:3000/api/cron/bulk-email', { headers: { authorization: 'Bearer wrong' } }))
    expect(res.status).toBe(401)
  })
})
