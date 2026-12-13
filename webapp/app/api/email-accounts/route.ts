import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { encrypt, safeDecrypt } from '@/lib/encryption'
import { checkRateLimit } from '@/lib/rateLimit'
import {
  detectMailSettings,
  emailDomain,
  friendlyMailError,
  normalizeAppPassword,
  presetForSmtpHost,
  type MailPreset,
} from '@/lib/mailSettings'
import { verifyImapLogin, verifySmtpLogin } from '@/lib/mailVerify'

// SMTP + IMAP login checks can take a few seconds each.
export const maxDuration = 30

function maskKey(val: string | null | undefined): string | null {
  if (!val) return null
  const dec = safeDecrypt(val)
  if (!dec || dec.length <= 4) return '****'
  return `${'*'.repeat(Math.max(dec.length - 4, 8))}${dec.slice(-4)}`
}

const ACCOUNT_SELECT = {
  id: true, provider: true, name: true, email: true,
  smtpHost: true, smtpPort: true, smtpUser: true,
  imapHost: true, imapPort: true,
  awsRegion: true, isDefault: true, dailyLimit: true, signature: true,
  warmupActive: true,
} as const

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const port = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const raw = await prisma.emailAccount.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    select: { ...ACCOUNT_SELECT, awsAccessKeyId: true, createdAt: true },
  })
  // Mask encrypted key — never return raw encrypted value to client
  const accounts = raw.map((a) => ({
    ...a,
    awsAccessKeyId: maskKey(a.awsAccessKeyId),
  }))
  return NextResponse.json({ accounts })
}

/**
 * Turns on reply detection for an SMTP mailbox that was connected before IMAP
 * was saved: derive the IMAP server, prove the login works, then store it.
 */
async function enableReplySync(userId: string, id: string) {
  const account = await prisma.emailAccount.findFirst({ where: { id, userId } })
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (account.provider !== 'smtp' || !account.smtpUser || !account.smtpPass) {
    return NextResponse.json({ error: 'Reply detection needs an SMTP mailbox with a saved password.' }, { status: 400 })
  }
  const preset = (account.smtpHost && presetForSmtpHost(account.smtpHost)) || (await detectMailSettings(account.email))
  if (!preset) {
    return NextResponse.json({
      error: 'Could not work out the IMAP server for this mailbox. Remove it and connect it again with Advanced settings.',
    }, { status: 422 })
  }
  try {
    await verifyImapLogin({ host: preset.imapHost, port: preset.imapPort, user: account.smtpUser, pass: safeDecrypt(account.smtpPass) ?? '' })
  } catch (err) {
    return NextResponse.json({ error: friendlyMailError(err, preset, 'IMAP') }, { status: 400 })
  }
  const updated = await prisma.emailAccount.update({
    where: { id },
    data: { imapHost: preset.imapHost, imapPort: preset.imapPort },
    select: ACCOUNT_SELECT,
  })
  return NextResponse.json({ account: updated })
}

export async function PATCH(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  const { id, dailyLimit, signature, warmupActive, isDefault } = body
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })

  if (body.enableReplySync === true) return enableReplySync(userId, String(id))

  const existing = await prisma.emailAccount.findFirst({ where: { id, userId } })
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  // When toggling isDefault on, atomically clear it on the others.
  if (isDefault === true) {
    await prisma.$transaction([
      prisma.emailAccount.updateMany({ where: { userId, id: { not: id } }, data: { isDefault: false } }),
      prisma.emailAccount.update({ where: { id }, data: { isDefault: true } }),
    ])
  }

  const updated = await prisma.emailAccount.update({
    where: { id },
    data: {
      ...(dailyLimit   !== undefined && { dailyLimit: Math.max(0, Math.min(100_000, Number(dailyLimit))) }),
      ...(signature    !== undefined && { signature: signature === '' ? null : String(signature) }),
      ...(warmupActive !== undefined && { warmupActive: Boolean(warmupActive) }),
    },
    select: ACCOUNT_SELECT,
  })
  return NextResponse.json({ account: updated })
}

/**
 * SMTP mailbox: only `email` + `smtpPass` are required. Server and IMAP
 * settings are detected from the address (or taken from the optional advanced
 * fields), the login is verified, and IMAP is saved so replies are detected.
 */
async function connectSmtpMailbox(userId: string, body: Record<string, unknown>) {
  const email = str(body.email).toLowerCase()
  const rawPass = typeof body.smtpPass === 'string' ? body.smtpPass : ''
  if (!emailDomain(email)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
  if (!rawPass.trim()) return NextResponse.json({ error: 'Enter the password or app password for this mailbox.' }, { status: 400 })

  const duplicate = await prisma.emailAccount.findFirst({
    where: { userId, email: { equals: email, mode: 'insensitive' } },
    select: { id: true },
  })
  if (duplicate) return NextResponse.json({ error: `${email} is already connected.` }, { status: 409 })

  let smtpHost = str(body.smtpHost).toLowerCase()
  let smtpPort = port(body.smtpPort)
  let imapHost = str(body.imapHost).toLowerCase()
  let imapPort = port(body.imapPort)

  let preset: MailPreset | null = smtpHost ? presetForSmtpHost(smtpHost) : await detectMailSettings(email)
  if (!smtpHost) {
    if (!preset) {
      return NextResponse.json({
        error: `We couldn't detect the mail server for ${emailDomain(email)}. Open Advanced settings and enter your SMTP server.`,
        needsAdvanced: true,
      }, { status: 422 })
    }
    smtpHost = preset.smtpHost
    smtpPort = preset.smtpPort
  }
  smtpPort ??= preset?.smtpPort ?? 587
  if (!imapHost && preset) {
    imapHost = preset.imapHost
    imapPort = preset.imapPort
  }
  imapPort ??= 993
  preset ??= await detectMailSettings(email) // only used for friendlier error messages

  const smtpUser = str(body.smtpUser) || email
  const pass = normalizeAppPassword(rawPass)

  try {
    await verifySmtpLogin({ host: smtpHost, port: smtpPort, user: smtpUser, pass })
  } catch (err) {
    return NextResponse.json({ error: friendlyMailError(err, preset, 'SMTP'), needsAdvanced: !preset }, { status: 400 })
  }

  // Reply detection is best effort: a mailbox that can send is still useful.
  let warning: string | null = null
  if (imapHost) {
    try {
      await verifyImapLogin({ host: imapHost, port: imapPort, user: smtpUser, pass })
    } catch (err) {
      warning = `Sending works, but reply detection could not sign in: ${friendlyMailError(err, preset, 'IMAP')}`
      imapHost = ''
    }
  } else {
    warning = 'Sending works. Add an IMAP server in Advanced settings so replies are detected automatically.'
  }

  const profile = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } })
  const name = str(body.name) || profile?.name?.trim() || email.split('@')[0]

  const count = await prisma.emailAccount.count({ where: { userId } })
  const account = await prisma.emailAccount.create({
    data: {
      userId, name, email, provider: 'smtp',
      smtpHost, smtpPort, smtpUser, smtpPass: encrypt(pass),
      imapHost: imapHost || null,
      imapPort: imapHost ? imapPort : null,
      isDefault: count === 0,
    },
    select: ACCOUNT_SELECT,
  })
  return NextResponse.json({ account, warning, provider: preset?.label ?? null }, { status: 201 })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  const { name, email, provider = 'smtp',
          awsRegion, awsAccessKeyId, awsSecretAccessKey, sendgridApiKey } = body

  if (provider === 'smtp') {
    // Each attempt opens live SMTP/IMAP logins — keep password guessing slow.
    if (!checkRateLimit(`email-connect:${userId}`, 10, 10 * 60_000).allowed) {
      return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes and try again.' }, { status: 429 })
    }
    return connectSmtpMailbox(userId, body)
  }

  if (!name || !email) return NextResponse.json({ error: 'name and email required' }, { status: 400 })
  if (provider === 'ses' && (!awsRegion || !awsAccessKeyId || !awsSecretAccessKey))
    return NextResponse.json({ error: 'AWS Region, Access Key ID and Secret Access Key required' }, { status: 400 })
  if (provider === 'sendgrid' && !sendgridApiKey)
    return NextResponse.json({ error: 'SendGrid API key required' }, { status: 400 })
  if (provider !== 'ses' && provider !== 'sendgrid')
    return NextResponse.json({ error: 'Unknown provider' }, { status: 400 })

  const count = await prisma.emailAccount.count({ where: { userId } })
  const account = await prisma.emailAccount.create({
    data: {
      userId, name, email, provider,
      // SES — all three fields encrypted at rest
      awsRegion:          provider === 'ses' ? awsRegion                      : null,
      awsAccessKeyId:     provider === 'ses' ? encrypt(awsAccessKeyId)        : null,
      awsSecretAccessKey: provider === 'ses' ? encrypt(awsSecretAccessKey)    : null,
      // SendGrid — API key encrypted at rest
      sendgridApiKey: provider === 'sendgrid' ? encrypt(sendgridApiKey) : null,
      isDefault: count === 0,
    },
    select: ACCOUNT_SELECT,
  })
  return NextResponse.json({ account }, { status: 201 })
}

export async function DELETE(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body?.id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  await prisma.emailAccount.deleteMany({ where: { id: body.id, userId } })

  // Campaigns without a mailbox pool send from the default account: if the
  // default was just removed, promote the oldest remaining one so sends don't stop.
  const hasDefault = await prisma.emailAccount.count({ where: { userId, isDefault: true } })
  if (hasDefault === 0) {
    const next = await prisma.emailAccount.findFirst({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    })
    if (next) await prisma.emailAccount.update({ where: { id: next.id }, data: { isDefault: true } })
  }
  return NextResponse.json({ ok: true })
}
