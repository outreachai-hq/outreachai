// Unified email transport — abstracts SMTP (nodemailer), AWS SES, and SendGrid
// so the rest of the codebase never branches on provider.

import crypto from 'crypto'
import nodemailer from 'nodemailer'
import { SESClient, SendEmailCommand, SendRawEmailCommand } from '@aws-sdk/client-ses'
import sgMail from '@sendgrid/mail'
import { Resend } from 'resend'
import { safeDecrypt } from '../encryption'

interface MailComposerInstance {
  compile(): { build(cb: (err: Error | null, msg: Buffer) => void): void }
}
type MailComposerCtor = new (mail: Record<string, unknown>) => MailComposerInstance
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MailComposer: MailComposerCtor = require('nodemailer/lib/mail-composer')

export interface EmailAccount {
  id: string
  provider: string
  name: string
  email: string
  // SMTP
  smtpHost?: string | null
  smtpPort?: number | null
  smtpUser?: string | null
  smtpPass?: string | null
  // SES
  awsRegion?: string | null
  awsAccessKeyId?: string | null
  awsSecretAccessKey?: string | null
  sesConfigurationSet?: string | null
  // SendGrid
  sendgridApiKey?: string | null
  signature?: string | null
}

export interface SendOptions {
  to: string
  subject: string
  html: string
  text?: string
  // List-Unsubscribe URL — required for bulk sends (RFC 8058 + Gmail compliance)
  listUnsubscribeUrl?: string
  // RFC 5322 threading headers (used by Booked agent replies + Reply Poller)
  messageId?: string
  inReplyTo?: string
  references?: string[]
}

export function buildAgentMessageId(agentRunId: string, senderEmail: string): string {
  const domain = senderEmail.includes('@') ? senderEmail.split('@')[1].trim() : 'outreachai.in'
  const rand = crypto.randomBytes(4).toString('hex')
  return `<run.${agentRunId}.${rand}@${domain || 'outreachai.in'}>`
}

// Returns the provider message ID (SES MessageId, etc.) for event correlation
export async function sendViaAccount(account: EmailAccount, opts: SendOptions): Promise<{ messageId?: string }> {
  if (account.provider === 'ses') {
    return sendViaSes(account, opts)
  } else if (account.provider === 'sendgrid') {
    await sendViaSendGrid(account, opts)
    return {}
  } else if (account.provider === 'resend') {
    return sendViaResend(account, opts)
  } else {
    await sendViaSmtp(account, opts)
    return {}
  }
}

// ── Verified Link Relay (Resend @outreachai.in with Reply-To user's inbox) ───

async function sendViaResend(account: EmailAccount, opts: SendOptions): Promise<{ messageId?: string }> {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('Verified email relay (RESEND_API_KEY) is not configured on this server')
  }

  const resend = new Resend(apiKey)
  const headers: Record<string, string> = {
    ...(opts.messageId && { 'Message-ID': opts.messageId }),
    ...(opts.inReplyTo && { 'In-Reply-To': opts.inReplyTo }),
    ...(opts.references?.length && { References: opts.references.join(' ') }),
    ...(opts.listUnsubscribeUrl && {
      'List-Unsubscribe': `<${opts.listUnsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    }),
  }

  const safeName = (account.name || account.email.split('@')[0]).replace(/"/g, '').trim()
  const res = await resend.emails.send({
    from: `${safeName} <outreach@outreachai.in>`,
    replyTo: account.email,
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text ?? opts.html.replace(/<[^>]+>/g, ''),
    ...(Object.keys(headers).length > 0 && { headers }),
  })

  if (res.error) {
    throw new Error(res.error.message || 'Resend send failed')
  }

  return { messageId: res.data?.id ?? opts.messageId }
}

// ── SMTP ──────────────────────────────────────────────────────────────────────

async function sendViaSmtp(account: EmailAccount, opts: SendOptions): Promise<void> {
  const transport = nodemailer.createTransport({
    host: account.smtpHost!,
    port: account.smtpPort ?? 587,
    secure: (account.smtpPort ?? 587) === 465,
    auth: { user: account.smtpUser!, pass: safeDecrypt(account.smtpPass) ?? '' },
    ignoreTLS: account.smtpPort === 1025, // local MailHog / Mailpit
    // nodemailer waits up to 2 min to connect and 10 min on a silent socket by
    // default; a stuck mail server would outlive the request. Fail fast instead.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  })
  await transport.sendMail({
    from: `"${account.name}" <${account.email}>`,
    to: opts.to,
    subject: opts.subject,
    text: opts.text ?? opts.html.replace(/<[^>]+>/g, ''),
    html: opts.html,
    ...(opts.messageId && { messageId: opts.messageId }),
    ...(opts.inReplyTo && { inReplyTo: opts.inReplyTo }),
    ...(opts.references?.length && { references: opts.references }),
    ...(opts.listUnsubscribeUrl && {
      headers: {
        'List-Unsubscribe': `<${opts.listUnsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }),
  })
}

// ── SES ───────────────────────────────────────────────────────────────────────

async function sendViaSes(account: EmailAccount, opts: SendOptions): Promise<{ messageId?: string }> {
  const accessKeyId     = safeDecrypt(account.awsAccessKeyId)
  const secretAccessKey = safeDecrypt(account.awsSecretAccessKey)

  if (!accessKeyId || !secretAccessKey || !account.awsRegion) {
    throw new Error('SES credentials incomplete — check awsRegion, awsAccessKeyId, awsSecretAccessKey')
  }

  const client = new SESClient({
    region: account.awsRegion,
    credentials: { accessKeyId, secretAccessKey },
  })

  const configSet = account.sesConfigurationSet || process.env.SES_CONFIGURATION_SET || undefined
  const from      = `"${account.name}" <${account.email}>`
  const plainText = opts.text ?? opts.html.replace(/<[^>]+>/g, '')

  // When custom RFC 5322 headers (Message-ID, In-Reply-To, References, List-Unsubscribe)
  // are required, compile raw MIME and send via SendRawEmailCommand with ConfigurationSetName.
  if (opts.messageId || opts.inReplyTo || opts.references?.length || opts.listUnsubscribeUrl) {
    const rawMime = await new Promise<Buffer>((resolve, reject) => {
      const composer = new MailComposer({
        from,
        to: opts.to,
        subject: opts.subject,
        text: plainText,
        html: opts.html,
        ...(opts.messageId && { messageId: opts.messageId }),
        ...(opts.inReplyTo && { inReplyTo: opts.inReplyTo }),
        ...(opts.references?.length && { references: opts.references }),
        ...(opts.listUnsubscribeUrl && {
          headers: {
            'List-Unsubscribe': `<${opts.listUnsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        }),
      })
      composer.compile().build((err, buf) => (err ? reject(err) : resolve(buf)))
    })

    const rawResult = await client.send(new SendRawEmailCommand({
      RawMessage: { Data: rawMime },
      ...(configSet ? { ConfigurationSetName: configSet } : {}),
    }))
    return { messageId: rawResult.MessageId }
  }

  const result = await client.send(new SendEmailCommand({
    Source: from,
    Destination: { ToAddresses: [opts.to] },
    Message: {
      Subject: { Data: opts.subject, Charset: 'UTF-8' },
      Body: {
        Html: { Data: opts.html, Charset: 'UTF-8' },
        Text: { Data: plainText, Charset: 'UTF-8' },
      },
    },
    ...(configSet ? { ConfigurationSetName: configSet } : {}),
  }))

  return { messageId: result.MessageId }
}

// ── SendGrid ──────────────────────────────────────────────────────────────────

async function sendViaSendGrid(account: EmailAccount, opts: SendOptions): Promise<void> {
  const apiKey = safeDecrypt(account.sendgridApiKey)
  if (!apiKey) throw new Error('SendGrid API key missing or could not be decrypted')

  sgMail.setApiKey(apiKey)
  const customHeaders: Record<string, string> = {
    ...(opts.messageId && { 'Message-ID': opts.messageId }),
    ...(opts.inReplyTo && { 'In-Reply-To': opts.inReplyTo }),
    ...(opts.references?.length && { References: opts.references.join(' ') }),
    ...(opts.listUnsubscribeUrl && {
      'List-Unsubscribe': `<${opts.listUnsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    }),
  }

  await sgMail.send({
    from: { name: account.name, email: account.email },
    to: opts.to,
    subject: opts.subject,
    html: opts.html,
    text: opts.text ?? opts.html.replace(/<[^>]+>/g, ''),
    ...(Object.keys(customHeaders).length > 0 && { headers: customHeaders }),
  })
}

// ── SES bounce classification ─────────────────────────────────────────────────
// SES throws MessageRejected for invalid recipient addresses.
// Combine with the existing SMTP isPermanentBounce check.

export function isSESPermanentBounce(err: unknown): boolean {
  const name = (err as { name?: string })?.name
  return name === 'MessageRejected' || name === 'InvalidParameterValue'
}

// SendGrid throws an error with code 400 for bad recipient addresses
export function isSendGridPermanentBounce(err: unknown): boolean {
  const code = (err as { code?: number })?.code
  const status = (err as { response?: { statusCode?: number } })?.response?.statusCode
  return code === 400 || status === 400 || status === 422
}
