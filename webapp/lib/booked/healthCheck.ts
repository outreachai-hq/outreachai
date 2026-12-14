import dns from 'dns'
import nodemailer from 'nodemailer'
import { prisma } from '../prisma'
import { safeDecrypt } from '../encryption'

export interface HealthCheckResult {
  domain: string
  spf: boolean
  dkim: boolean
  dkimSelector: string | null
  dmarc: boolean
  smtpOk: boolean
  smtpError?: string
  imapOk: boolean
  imapError?: string
  warmupDays: number
  warmupReady: boolean
  warnings: string[]
  readyForLaunch: boolean
}

const DKIM_SELECTORS = [
  'google',
  'default',
  'selector1',
  'selector2',
  's1',
  's2',
  'k1',
  'amazonses',
  'mail',
  'dkim',
] as const

async function resolveTxtSafe(host: string, timeoutMs = 2500): Promise<string[]> {
  try {
    const records = await Promise.race([
      dns.promises.resolveTxt(host),
      new Promise<string[][]>((_, reject) =>
        setTimeout(() => reject(new Error('DNS timeout')), timeoutMs),
      ),
    ])
    return records.map((chunks) => chunks.join(''))
  } catch {
    return []
  }
}

export async function checkEmailAccountHealth(opts: {
  accountId: string
  userId: string
  testConnections?: boolean
}): Promise<HealthCheckResult | null> {
  const account = await prisma.emailAccount.findFirst({
    where: { id: opts.accountId, userId: opts.userId },
    include: { warmupAccount: true },
  })
  if (!account) return null

  const domain = account.email.split('@')[1]?.trim().toLowerCase() || ''
  const warnings: string[] = []

  let spf = false
  let dmarc = false
  let dkim = false
  let dkimSelector: string | null = null

  if (domain && domain.includes('.')) {
    const [rootTxt, dmarcTxt] = await Promise.all([
      resolveTxtSafe(domain),
      resolveTxtSafe(`_dmarc.${domain}`),
    ])
    spf = rootTxt.some((r) => /v=spf1/i.test(r))
    dmarc = dmarcTxt.some((r) => /v=dmarc1/i.test(r))

    for (const sel of DKIM_SELECTORS) {
      const txt = await resolveTxtSafe(`${sel}._domainkey.${domain}`, 1200)
      if (txt.some((r) => /v=dkim1|k=rsa|p=/i.test(r))) {
        dkim = true
        dkimSelector = sel
        break
      }
    }
  }

  if (!spf) warnings.push(`Missing SPF TXT record on ${domain || 'sender domain'}`)
  if (!dmarc) warnings.push(`Missing DMARC TXT record on _dmarc.${domain || 'domain'}`)
  if (!dkim) warnings.push('Could not verify DKIM record across common selectors')

  const warmupStart = account.warmupAccount?.createdAt ?? account.createdAt
  const warmupDays = Math.max(
    0,
    Math.floor((Date.now() - warmupStart.getTime()) / (24 * 60 * 60 * 1000)),
  )
  const warmupReady =
    warmupDays >= 14 || Boolean(account.warmupAccount?.status === 'active' && warmupDays >= 7)
  if (!warmupReady) {
    warnings.push(`Account age/warmup is ${warmupDays}d (14+ days recommended before high volume)`)
  }

  let smtpOk =
    account.provider === 'ses'
      ? Boolean(account.awsAccessKeyId && account.awsSecretAccessKey)
      : account.provider === 'sendgrid'
        ? Boolean(account.sendgridApiKey)
        : account.provider === 'resend'
          ? Boolean(process.env.RESEND_API_KEY)
          : Boolean(account.smtpHost && account.smtpUser && account.smtpPass)
  let smtpError: string | undefined

  let imapOk =
    account.provider === 'resend' ||
    Boolean(account.imapHost && account.smtpUser && account.smtpPass)
  let imapError: string | undefined

  if (!smtpOk) {
    smtpError = 'Sending credentials are incomplete'
    warnings.push(smtpError)
  }
  if (!imapOk) {
    imapError = 'IMAP host/credentials missing — inbound reply polling needs IMAP configured'
    warnings.push(imapError)
  }

  if (opts.testConnections) {
    if (
      account.provider !== 'ses' &&
      account.provider !== 'sendgrid' &&
      account.provider !== 'resend' &&
      smtpOk
    ) {
      try {
        const transport = nodemailer.createTransport({
          host: account.smtpHost!,
          port: account.smtpPort ?? 587,
          secure: (account.smtpPort ?? 587) === 465,
          auth: {
            user: account.smtpUser!,
            pass: safeDecrypt(account.smtpPass) ?? '',
          },
          connectionTimeout: 4500,
          greetingTimeout: 4500,
        })
        await transport.verify()
        smtpOk = true
      } catch (err) {
        smtpOk = false
        smtpError = err instanceof Error ? err.message : 'SMTP verification failed'
        warnings.push(`SMTP check failed: ${smtpError}`)
      }
    }

    if (account.imapHost && account.smtpUser && account.smtpPass) {
      try {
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
        await Promise.race([
          (async () => {
            await client.connect()
            await client.logout()
          })(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('IMAP timeout')), 5000),
          ),
        ])
        imapOk = true
      } catch (err) {
        imapOk = false
        imapError = err instanceof Error ? err.message : 'IMAP connection failed'
        warnings.push(`IMAP check failed: ${imapError}`)
      }
    }
  }

  return {
    domain,
    spf,
    dkim,
    dkimSelector,
    dmarc,
    smtpOk,
    smtpError,
    imapOk,
    imapError,
    warmupDays,
    warmupReady,
    warnings,
    readyForLaunch: smtpOk && imapOk,
  }
}
