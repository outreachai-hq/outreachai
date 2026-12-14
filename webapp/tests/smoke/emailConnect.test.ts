import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/mailVerify', () => ({
  verifySmtpLogin: vi.fn(),
  verifyImapLogin: vi.fn(),
}))
vi.mock('@/lib/encryption', () => ({
  encrypt: (v: string) => `enc:${v}`,
  safeDecrypt: (v: string | null) => (v ? v.replace(/^enc:/, '') : null),
}))
// Custom domains are resolved through MX; keep tests offline and deterministic.
vi.mock('dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('dns')>()
  return { ...actual, promises: { ...actual.promises, resolveMx: vi.fn().mockRejectedValue(new Error('ENOTFOUND')) } }
})

import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { clearRateLimitsForTest } from '@/lib/rateLimit'
import { verifyImapLogin, verifySmtpLogin } from '@/lib/mailVerify'
import {
  detectMailSettings,
  friendlyMailError,
  normalizeAppPassword,
  presetForDomain,
  presetForSmtpHost,
} from '@/lib/mailSettings'
import { DELETE, PATCH, POST } from '@/app/api/email-accounts/route'

const post = (body: unknown) =>
  POST(new NextRequest('http://localhost/api/email-accounts', { method: 'POST', body: JSON.stringify(body) }))
const patch = (body: unknown) =>
  PATCH(new NextRequest('http://localhost/api/email-accounts', { method: 'PATCH', body: JSON.stringify(body) }))

describe('mail settings detection', () => {
  it('knows consumer providers by domain', () => {
    expect(presetForDomain('gmail.com')).toMatchObject({ smtpHost: 'smtp.gmail.com', smtpPort: 587, imapHost: 'imap.gmail.com', imapPort: 993 })
    expect(presetForDomain('Hotmail.com')).toMatchObject({ smtpHost: 'smtp-mail.outlook.com', imapHost: 'outlook.office365.com' })
    expect(presetForDomain('zohomail.in')).toMatchObject({ smtpHost: 'smtp.zoho.in', imapHost: 'imap.zoho.in' })
    expect(presetForDomain('acme.io')).toBeNull()
  })

  it('detects custom domains from their MX records', async () => {
    const mx = (...hosts: string[]) => async () => hosts.map((exchange, priority) => ({ exchange, priority }))
    expect(await detectMailSettings('me@acme.io', mx('aspmx.l.google.com'))).toMatchObject({ id: 'google-workspace', smtpHost: 'smtp.gmail.com' })
    expect(await detectMailSettings('me@acme.io', mx('acme-io.mail.protection.outlook.com'))).toMatchObject({ id: 'microsoft365', smtpHost: 'smtp.office365.com' })
    expect(await detectMailSettings('me@acme.in', mx('mx.zoho.in.'))).toMatchObject({ id: 'zoho-in' })
    expect(await detectMailSettings('me@acme.io', mx('mx1.unknown-host.net'))).toBeNull()
    expect(await detectMailSettings('me@acme.io', async () => { throw new Error('ENOTFOUND') })).toBeNull()
    expect(await detectMailSettings('not-an-email')).toBeNull()
  })

  it('maps a typed SMTP host to its IMAP server', () => {
    expect(presetForSmtpHost('SMTP.office365.com')).toMatchObject({ imapHost: 'outlook.office365.com' })
    expect(presetForSmtpHost('mail.acme.io')).toBeNull()
  })

  it('strips display spaces from app passwords only', () => {
    expect(normalizeAppPassword('abcd efgh ijkl mnop')).toBe('abcdefghijklmnop')
    expect(normalizeAppPassword(' abcd efgh ijkl mnop ')).toBe('abcdefghijklmnop')
    expect(normalizeAppPassword('my secret pass')).toBe('my secret pass')
  })

  it('explains auth and network failures in plain words', () => {
    const gmail = presetForDomain('gmail.com')
    expect(friendlyMailError({ code: 'EAUTH', message: '535 Username and Password not accepted' }, gmail))
      .toContain('https://myaccount.google.com/apppasswords')
    expect(friendlyMailError({ code: 'ETIMEDOUT', message: 'Connection timeout' }, null)).toContain('Could not reach the SMTP server')
  })
})

describe('POST /api/email-accounts (smtp)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearRateLimitsForTest()
    vi.mocked(verifySmtpLogin).mockResolvedValue(undefined)
    vi.mocked(verifyImapLogin).mockResolvedValue(undefined)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.emailAccount.count).mockResolvedValue(0)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ name: 'Shaurya' } as never)
    vi.mocked(prisma.emailAccount.create).mockImplementation((async (args: { data: Record<string, unknown> }) => ({ id: 'acc_1', ...args.data })) as never)
  })

  it('connects with only email + app password and saves SMTP and IMAP', async () => {
    const res = await post({ provider: 'smtp', email: 'Me@Gmail.com', smtpPass: 'abcd efgh ijkl mnop' })
    expect(res.status).toBe(201)
    expect(verifySmtpLogin).toHaveBeenCalledWith({ host: 'smtp.gmail.com', port: 587, user: 'me@gmail.com', pass: 'abcdefghijklmnop' })
    expect(verifyImapLogin).toHaveBeenCalledWith({ host: 'imap.gmail.com', port: 993, user: 'me@gmail.com', pass: 'abcdefghijklmnop' })
    const data = vi.mocked(prisma.emailAccount.create).mock.calls[0][0].data
    expect(data).toMatchObject({
      name: 'Shaurya', email: 'me@gmail.com', provider: 'smtp',
      smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpUser: 'me@gmail.com', smtpPass: 'enc:abcdefghijklmnop',
      imapHost: 'imap.gmail.com', imapPort: 993, isDefault: true,
    })
    const json = await res.json()
    expect(json.warning).toBeNull()
    expect(json.provider).toBe('Gmail')
  })

  it('rejects a wrong password with an app-password hint and saves nothing', async () => {
    vi.mocked(verifySmtpLogin).mockRejectedValue(Object.assign(new Error('Invalid login: 535-5.7.8'), { code: 'EAUTH', responseCode: 535 }))
    const res = await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: 'normal-password' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('app password')
    expect(prisma.emailAccount.create).not.toHaveBeenCalled()
  })

  it('asks for advanced settings when the provider cannot be detected', async () => {
    const res = await post({ provider: 'smtp', email: 'me@acme.io', smtpPass: 'secret' })
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ needsAdvanced: true })
    expect(verifySmtpLogin).not.toHaveBeenCalled()
  })

  it('uses advanced SMTP/IMAP settings for unknown providers', async () => {
    const res = await post({
      provider: 'smtp', email: 'me@acme.io', smtpPass: 'secret', name: 'Sales Team',
      smtpHost: 'mail.acme.io', smtpPort: '465', imapHost: 'mail.acme.io', imapPort: '993',
    })
    expect(res.status).toBe(201)
    expect(verifySmtpLogin).toHaveBeenCalledWith({ host: 'mail.acme.io', port: 465, user: 'me@acme.io', pass: 'secret' })
    expect(vi.mocked(prisma.emailAccount.create).mock.calls[0][0].data).toMatchObject({ name: 'Sales Team', imapHost: 'mail.acme.io', imapPort: 993 })
  })

  it('still connects when only IMAP fails, with a warning and no IMAP saved', async () => {
    vi.mocked(verifyImapLogin).mockRejectedValue(new Error('Command failed'))
    const res = await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: 'abcdefghijklmnop' })
    expect(res.status).toBe(201)
    expect((await res.json()).warning).toContain('reply detection')
    expect(vi.mocked(prisma.emailAccount.create).mock.calls[0][0].data).toMatchObject({ imapHost: null, imapPort: null })
  })

  it('refuses to connect the same mailbox twice', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({ id: 'existing' } as never)
    const res = await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: 'x' })
    expect(res.status).toBe(409)
    expect(verifySmtpLogin).not.toHaveBeenCalled()
  })

  it('validates input and auth', async () => {
    expect((await post({ provider: 'smtp', email: 'nope', smtpPass: 'x' })).status).toBe(400)
    expect((await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: '  ' })).status).toBe(400)
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    expect((await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: 'x' })).status).toBe(401)
  })

  it('rate-limits repeated connect attempts', async () => {
    vi.mocked(verifySmtpLogin).mockRejectedValue(Object.assign(new Error('auth'), { code: 'EAUTH' }))
    for (let i = 0; i < 10; i++) await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: `guess${i}` })
    expect((await post({ provider: 'smtp', email: 'me@gmail.com', smtpPass: 'guess11' })).status).toBe(429)
  })
})

describe('PATCH /api/email-accounts enableReplySync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(verifyImapLogin).mockResolvedValue(undefined)
    vi.mocked(prisma.emailAccount.update).mockImplementation((async (args: { data: Record<string, unknown> }) => ({ id: 'acc_1', ...args.data })) as never)
  })

  it('derives IMAP from the saved SMTP host, verifies it and saves it', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({
      id: 'acc_1', provider: 'smtp', email: 'me@acme.io', smtpHost: 'smtp.office365.com', smtpUser: 'me@acme.io', smtpPass: 'enc:pw',
    } as never)
    const res = await patch({ id: 'acc_1', enableReplySync: true })
    expect(res.status).toBe(200)
    expect(verifyImapLogin).toHaveBeenCalledWith({ host: 'outlook.office365.com', port: 993, user: 'me@acme.io', pass: 'pw' })
    expect(vi.mocked(prisma.emailAccount.update).mock.calls[0][0].data).toEqual({ imapHost: 'outlook.office365.com', imapPort: 993 })
  })

  it('reports an IMAP login failure without saving', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue({
      id: 'acc_1', provider: 'smtp', email: 'me@gmail.com', smtpHost: 'smtp.gmail.com', smtpUser: 'me@gmail.com', smtpPass: 'enc:pw',
    } as never)
    vi.mocked(verifyImapLogin).mockRejectedValue(Object.assign(new Error('Authentication failed'), { authenticationFailed: true }))
    const res = await patch({ id: 'acc_1', enableReplySync: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('app password')
    expect(prisma.emailAccount.update).not.toHaveBeenCalled()
  })

  it('returns 404 for another user\'s mailbox', async () => {
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValue(null)
    expect((await patch({ id: 'other', enableReplySync: true })).status).toBe(404)
  })
})

describe('DELETE /api/email-accounts', () => {
  const del = (id: string) =>
    DELETE(new NextRequest('http://localhost/api/email-accounts', { method: 'DELETE', body: JSON.stringify({ id }) }))

  it('promotes the oldest remaining mailbox when the default one is deleted', async () => {
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(0)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce({ id: 'ea_next' } as never)
    expect((await del('ea_default')).status).toBe(200)
    expect(prisma.emailAccount.update).toHaveBeenCalledWith({ where: { id: 'ea_next' }, data: { isDefault: true } })
  })

  it('leaves the default alone when another default still exists', async () => {
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(1)
    vi.mocked(prisma.emailAccount.update).mockClear()
    await del('ea_other')
    expect(prisma.emailAccount.update).not.toHaveBeenCalled()
  })
})

describe('1-click / magic-link email connect (no App Password)', () => {
  it('connects instantly when email matches logged-in session email', async () => {
    const { POST: magicPost } = await import('@/app/api/email-accounts/magic-connect/route')
    vi.mocked(auth).mockResolvedValue({
      user: { id: 'u1', email: 'outreachai.in@gmail.com', name: 'Shaurya' },
    } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      email: 'outreachai.in@gmail.com',
      name: 'Shaurya',
    } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(0)
    vi.mocked(prisma.emailAccount.create).mockResolvedValueOnce({
      id: 'ea_magic_1',
      provider: 'resend',
      name: 'Shaurya',
      email: 'outreachai.in@gmail.com',
      smtpHost: null,
      smtpPort: null,
      smtpUser: null,
      imapHost: null,
      isDefault: true,
      dailyLimit: 50,
      signature: null,
      warmupActive: false,
    } as never)

    const res = await magicPost(
      new NextRequest('http://localhost/api/email-accounts/magic-connect', {
        method: 'POST',
        body: JSON.stringify({
          action: 'instant_session_connect',
          email: 'outreachai.in@gmail.com',
          name: 'Shaurya',
        }),
      }),
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.account).toMatchObject({
      provider: 'resend',
      email: 'outreachai.in@gmail.com',
      isDefault: true,
    })
  })

  it('verifies magic link GET redirect and 6-digit code', async () => {
    const { createMagicEmailToken } = await import('@/lib/email/magicToken')
    const { GET: magicVerifyGet } = await import('@/app/api/email-accounts/magic-verify/route')
    const { POST: magicPost } = await import('@/app/api/email-accounts/magic-connect/route')

    const token = createMagicEmailToken({
      userId: 'u1',
      email: 'team@acme.com',
      name: 'Team Acme',
      code: '654321',
    })

    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce(null)
    vi.mocked(prisma.emailAccount.count).mockResolvedValueOnce(0)
    vi.mocked(prisma.emailAccount.create).mockResolvedValueOnce({
      id: 'ea_magic_2',
      provider: 'resend',
      name: 'Team Acme',
      email: 'team@acme.com',
      smtpHost: null,
      smtpPort: null,
      smtpUser: null,
      imapHost: null,
      isDefault: true,
      dailyLimit: 50,
      signature: null,
      warmupActive: false,
    } as never)

    const getRes = await magicVerifyGet(
      new NextRequest(`http://localhost/api/email-accounts/magic-verify?token=${encodeURIComponent(token)}&returnTo=/onboarding`),
    )
    expect(getRes.status).toBe(307)
    expect(getRes.headers.get('location')).toContain('/onboarding?emailConnected=1')

    // Also verify 6-digit code path
    vi.mocked(auth).mockResolvedValue({ user: { id: 'u1', email: 'shaurya@gmail.com' } } as never)
    vi.mocked(prisma.emailAccount.findFirst).mockResolvedValueOnce({
      id: 'ea_magic_2',
      provider: 'resend',
      name: 'Team Acme',
      email: 'team@acme.com',
      smtpHost: null,
      smtpPort: null,
      smtpUser: null,
      imapHost: null,
      isDefault: true,
      dailyLimit: 50,
      signature: null,
      warmupActive: false,
    } as never)

    const codeRes = await magicPost(
      new NextRequest('http://localhost/api/email-accounts/magic-connect', {
        method: 'POST',
        body: JSON.stringify({
          action: 'verify_code',
          challengeToken: token,
          code: '654321',
        }),
      }),
    )
    expect(codeRes.status).toBe(201)
  })
})
