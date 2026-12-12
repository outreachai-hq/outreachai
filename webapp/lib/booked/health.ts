import { promises as dns } from 'dns'
import nodemailer from 'nodemailer'
import { SESClient, GetSendQuotaCommand } from '@aws-sdk/client-ses'
import type { EmailAccount } from '@prisma/client'
import { safeDecrypt } from '../encryption'

export interface AccountHealthReport {
  accountId: string
  email: string
  domain: string
  provider: string
  dns: {
    spf: boolean
    dkim: 'pass' | 'unknown' | 'fail'
    dkimSelector: string | null
    dmarc: boolean
  }
  smtp: {
    ok: boolean
    message: string
  }
  imap: {
    configured: boolean
    ok: boolean
    message: string
  }
  warmup: {
    active: boolean
    dailyLimit: number
    recommendation: string | null
  }
  readyForAutopilot: boolean
  blockers: string[]
  warnings: string[]
}

const COMMON_DKIM_SELECTORS = [
  'google',
  'default',
  'selector1',
  'selector2',
  's1',
  's2',
  'k1',
  'resend',
  'mail',
  'smtp',
]

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'yahoo.com',
  'icloud.com',
])

export async function checkDomainDnsHealth(domain: string): Promise<{
  spf: boolean
  dkim: 'pass' | 'unknown' | 'fail'
  dkimSelector: string | null
  dmarc: boolean
}> {
  if (!domain) {
    return { spf: false, dkim: 'fail', dkimSelector: null, dmarc: false }
  }

  let spf = false
  let dmarc = false
  let dkim: 'pass' | 'unknown' | 'fail' = 'unknown'
  let dkimSelector: string | null = null

  try {
    const txt = await dns.resolveTxt(domain)
    spf = txt.some((chunks) => chunks.join('').toLowerCase().includes('v=spf1'))
  } catch {
    spf = false
  }

  try {
    const dmarcTxt = await dns.resolveTxt(`_dmarc.${domain}`)
    dmarc = dmarcTxt.some((chunks) => chunks.join('').toUpperCase().includes('V=DMARC1'))
  } catch {
    dmarc = false
  }

  for (const sel of COMMON_DKIM_SELECTORS) {
    const host = `${sel}._domainkey.${domain}`
    try {
      const records = await dns.resolveTxt(host)
      if (records.some((chunks) => chunks.join('').toLowerCase().includes('p='))) {
        dkim = 'pass'
        dkimSelector = sel
        break
      }
    } catch {
      // Try CNAME (e.g. SendGrid / SES / Postmark delegated DKIM)
      try {
        const cnames = await dns.resolveCname(host)
        if (cnames.length > 0) {
          dkim = 'pass'
          dkimSelector = sel
          break
        }
      } catch {
        // selector not present
      }
    }
  }

  return { spf, dkim, dkimSelector, dmarc }
}

export async function checkEmailAccountHealth(
  account: EmailAccount,
  opts?: { skipLiveAuth?: boolean },
): Promise<AccountHealthReport> {
  const domain = account.email.split('@')[1]?.trim().toLowerCase() ?? ''
  const dnsResult = await checkDomainDnsHealth(domain)

  const blockers: string[] = []
  const warnings: string[] = []

  if (FREE_WEBMAIL_DOMAINS.has(domain)) {
    warnings.push(
      `${domain} is a personal webmail domain. Use a dedicated secondary B2B domain for safe cold outreach.`,
    )
  } else {
    if (!dnsResult.spf) {
      blockers.push(`Missing SPF TXT record (v=spf1) on ${domain}.`)
    }
    if (!dnsResult.dmarc) {
      blockers.push(`Missing DMARC TXT record (v=DMARC1) on _dmarc.${domain}.`)
    }
    if (dnsResult.dkim === 'unknown') {
      warnings.push(
        `Could not auto-detect a standard DKIM selector on ${domain}; verify your ESP's custom DKIM selector is active.`,
      )
    }
  }

  let smtpOk = false
  let smtpMsg = 'Not tested'

  if (opts?.skipLiveAuth) {
    smtpOk = true
    smtpMsg = 'Skipped live login check'
  } else if (account.provider === 'ses') {
    const accessKeyId = safeDecrypt(account.awsAccessKeyId)
    const secretAccessKey = safeDecrypt(account.awsSecretAccessKey)
    if (!accessKeyId || !secretAccessKey || !account.awsRegion) {
      smtpMsg = 'SES credentials incomplete'
      blockers.push('AWS SES credentials are missing or invalid.')
    } else {
      try {
        const ses = new SESClient({
          region: account.awsRegion,
          credentials: { accessKeyId, secretAccessKey },
        })
        const quota = await ses.send(new GetSendQuotaCommand({}))
        smtpOk = true
        smtpMsg = `SES connected (${Math.round(quota.Max24HourSend ?? 0)}/24h quota)`
      } catch (err) {
        smtpMsg = err instanceof Error ? err.message : 'SES auth failed'
        blockers.push(`AWS SES authentication failed: ${smtpMsg}`)
      }
    }
  } else if (account.provider === 'sendgrid') {
    const sgKey = safeDecrypt(account.sendgridApiKey)
    if (sgKey && sgKey.startsWith('SG.')) {
      smtpOk = true
      smtpMsg = 'SendGrid API key present'
    } else {
      smtpMsg = 'SendGrid API key missing or invalid'
      blockers.push(smtpMsg)
    }
  } else {
    if (!account.smtpHost || !account.smtpUser || !account.smtpPass) {
      smtpMsg = 'SMTP host/user/password incomplete'
      blockers.push('SMTP credentials are incomplete.')
    } else {
      try {
        const transport = nodemailer.createTransport({
          host: account.smtpHost,
          port: account.smtpPort ?? 587,
          secure: (account.smtpPort ?? 587) === 465,
          auth: {
            user: account.smtpUser,
            pass: safeDecrypt(account.smtpPass) ?? '',
          },
          connectionTimeout: 6000,
          greetingTimeout: 6000,
        })
        await transport.verify()
        smtpOk = true
        smtpMsg = `SMTP verified (${account.smtpHost}:${account.smtpPort ?? 587})`
      } catch (err) {
        smtpMsg = err instanceof Error ? err.message : 'SMTP login failed'
        blockers.push(`SMTP login failed: ${smtpMsg}`)
      }
    }
  }

  const imapConfigured = Boolean(account.imapHost && account.smtpUser && account.smtpPass)
  let imapOk = false
  let imapMsg = imapConfigured ? 'Not tested' : 'IMAP not configured — replies will not auto-sync'

  if (!imapConfigured) {
    warnings.push('IMAP host is not configured on this mailbox. Add IMAP settings so Booked can detect prospect replies.')
  } else if (opts?.skipLiveAuth) {
    imapOk = true
    imapMsg = 'Skipped live IMAP check'
  } else {
    try {
      const { ImapFlow } = await import('imapflow')
      const client = new ImapFlow({
        host: account.imapHost!,
        port: account.imapPort ?? 993,
        secure: (account.imapPort ?? 993) === 993,
        auth: {
          user: account.smtpUser!,
          pass: safeDecrypt(account.smtpPass) ?? '',
        },
        logger: false,
      })
      await client.connect()
      await client.logout().catch(() => {})
      imapOk = true
      imapMsg = `IMAP verified (${account.imapHost}:${account.imapPort ?? 993})`
    } catch (err) {
      imapMsg = err instanceof Error ? err.message : 'IMAP login failed'
      warnings.push(`IMAP login failed: ${imapMsg}`)
    }
  }

  let warmupRec: string | null = null
  if (!account.warmupActive) {
    warmupRec = 'Enable 2-week Email Warmup before scaling past 30 emails/day.'
    warnings.push(warmupRec)
  }
  if (account.dailyLimit > 50) {
    warnings.push(`Daily limit is set to ${account.dailyLimit}. Keep per-mailbox cold volume at 30–50/day.`)
  }

  return {
    accountId: account.id,
    email: account.email,
    domain,
    provider: account.provider,
    dns: dnsResult,
    smtp: { ok: smtpOk, message: smtpMsg },
    imap: { configured: imapConfigured, ok: imapOk, message: imapMsg },
    warmup: {
      active: account.warmupActive,
      dailyLimit: account.dailyLimit,
      recommendation: warmupRec,
    },
    readyForAutopilot: blockers.length === 0,
    blockers,
    warnings,
  }
}
