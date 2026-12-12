// Live login checks used when a mailbox is connected, so a wrong password is
// caught in the form instead of on the first campaign send.

import nodemailer from 'nodemailer'

export interface MailboxCredentials {
  host: string
  port: number
  user: string
  pass: string
}

const TIMEOUT_MS = 10_000

export async function verifySmtpLogin(c: MailboxCredentials): Promise<void> {
  const transport = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.port === 465,
    auth: { user: c.user, pass: c.pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })
  try {
    await transport.verify()
  } finally {
    transport.close()
  }
}

export async function verifyImapLogin(c: MailboxCredentials): Promise<void> {
  const { ImapFlow } = await import('imapflow')
  const client = new ImapFlow({
    host: c.host,
    port: c.port,
    secure: c.port === 993,
    auth: { user: c.user, pass: c.pass },
    logger: false,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  })
  // imapflow emits 'error' on socket failures; without a listener Node would throw.
  client.on('error', () => {})
  try {
    await client.connect()
  } finally {
    await client.logout().catch(() => client.close())
  }
}
