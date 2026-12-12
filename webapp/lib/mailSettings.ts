// Auto-detects SMTP + IMAP settings from an email address so users can connect a
// mailbox with just "email + app password". Known consumer domains are matched
// directly; custom domains are resolved through their MX records (Google
// Workspace, Microsoft 365, Zoho, Titan, GoDaddy, Hostinger, Fastmail…).

import { promises as dns } from 'dns'

export interface MailPreset {
  id: string
  label: string
  smtpHost: string
  smtpPort: number
  imapHost: string
  imapPort: number
  /** What the password field should ask for. */
  passwordLabel: string
  /** Where the user creates an app password, when the provider needs one. */
  appPasswordUrl?: string
  /** One-line tip shown under the email field. */
  hint: string
}

const GOOGLE: MailPreset = {
  id: 'google',
  label: 'Gmail',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 587,
  imapHost: 'imap.gmail.com',
  imapPort: 993,
  passwordLabel: 'Google app password (16 letters)',
  appPasswordUrl: 'https://myaccount.google.com/apppasswords',
  hint: 'Google needs an App Password, not your normal password. 2-Step Verification must be on.',
}

const PRESETS = {
  google: GOOGLE,
  googleWorkspace: { ...GOOGLE, id: 'google-workspace', label: 'Google Workspace' },
  outlook: {
    id: 'outlook',
    label: 'Outlook.com',
    smtpHost: 'smtp-mail.outlook.com',
    smtpPort: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    passwordLabel: 'Outlook app password',
    appPasswordUrl: 'https://account.live.com/proofs/AppPassword',
    hint: 'Use a Microsoft app password. If Microsoft blocks it, connect with SendGrid or Amazon SES instead.',
  },
  microsoft365: {
    id: 'microsoft365',
    label: 'Microsoft 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    passwordLabel: 'Mailbox password or app password',
    appPasswordUrl: 'https://mysignins.microsoft.com/security-info',
    hint: 'Your Microsoft 365 admin must allow "Authenticated SMTP" for this mailbox.',
  },
  yahoo: {
    id: 'yahoo',
    label: 'Yahoo Mail',
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    passwordLabel: 'Yahoo app password',
    appPasswordUrl: 'https://login.yahoo.com/account/security',
    hint: 'Yahoo needs an app password (Account security → Generate app password).',
  },
  aol: {
    id: 'aol',
    label: 'AOL Mail',
    smtpHost: 'smtp.aol.com',
    smtpPort: 465,
    imapHost: 'imap.aol.com',
    imapPort: 993,
    passwordLabel: 'AOL app password',
    appPasswordUrl: 'https://login.aol.com/account/security',
    hint: 'AOL needs an app password (Account security → Generate app password).',
  },
  icloud: {
    id: 'icloud',
    label: 'iCloud Mail',
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    passwordLabel: 'Apple app-specific password',
    appPasswordUrl: 'https://account.apple.com/account/manage',
    hint: 'Apple needs an app-specific password (Sign-In and Security → App-Specific Passwords).',
  },
  zoho: {
    id: 'zoho',
    label: 'Zoho Mail',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    passwordLabel: 'Zoho password or app password',
    appPasswordUrl: 'https://accounts.zoho.com/home#security/app_password',
    hint: 'If 2FA is on, create an app password in Zoho Accounts → Security → App Passwords.',
  },
  zohoIn: {
    id: 'zoho-in',
    label: 'Zoho Mail (India)',
    smtpHost: 'smtp.zoho.in',
    smtpPort: 465,
    imapHost: 'imap.zoho.in',
    imapPort: 993,
    passwordLabel: 'Zoho password or app password',
    appPasswordUrl: 'https://accounts.zoho.in/home#security/app_password',
    hint: 'If 2FA is on, create an app password in Zoho Accounts → Security → App Passwords.',
  },
  zohoEu: {
    id: 'zoho-eu',
    label: 'Zoho Mail (EU)',
    smtpHost: 'smtp.zoho.eu',
    smtpPort: 465,
    imapHost: 'imap.zoho.eu',
    imapPort: 993,
    passwordLabel: 'Zoho password or app password',
    appPasswordUrl: 'https://accounts.zoho.eu/home#security/app_password',
    hint: 'If 2FA is on, create an app password in Zoho Accounts → Security → App Passwords.',
  },
  yandex: {
    id: 'yandex',
    label: 'Yandex Mail',
    smtpHost: 'smtp.yandex.com',
    smtpPort: 465,
    imapHost: 'imap.yandex.com',
    imapPort: 993,
    passwordLabel: 'Yandex app password',
    hint: 'Yandex needs an app password for mail clients.',
  },
  fastmail: {
    id: 'fastmail',
    label: 'Fastmail',
    smtpHost: 'smtp.fastmail.com',
    smtpPort: 465,
    imapHost: 'imap.fastmail.com',
    imapPort: 993,
    passwordLabel: 'Fastmail app password',
    appPasswordUrl: 'https://app.fastmail.com/settings/security/apps',
    hint: 'Fastmail needs an app password (Settings → Privacy & Security → App passwords).',
  },
  titan: {
    id: 'titan',
    label: 'Titan Mail',
    smtpHost: 'smtp.titan.email',
    smtpPort: 465,
    imapHost: 'imap.titan.email',
    imapPort: 993,
    passwordLabel: 'Mailbox password',
    hint: 'Use the password you sign in to Titan webmail with.',
  },
  godaddy: {
    id: 'godaddy',
    label: 'GoDaddy Email',
    smtpHost: 'smtpout.secureserver.net',
    smtpPort: 465,
    imapHost: 'imap.secureserver.net',
    imapPort: 993,
    passwordLabel: 'Mailbox password',
    hint: 'Use the password you sign in to GoDaddy webmail with.',
  },
  hostinger: {
    id: 'hostinger',
    label: 'Hostinger Email',
    smtpHost: 'smtp.hostinger.com',
    smtpPort: 465,
    imapHost: 'imap.hostinger.com',
    imapPort: 993,
    passwordLabel: 'Mailbox password',
    hint: 'Use the password you sign in to Hostinger webmail with.',
  },
} satisfies Record<string, MailPreset>

const DOMAIN_PRESETS: Record<string, MailPreset> = {
  'gmail.com': PRESETS.google,
  'googlemail.com': PRESETS.google,
  'outlook.com': PRESETS.outlook,
  'hotmail.com': PRESETS.outlook,
  'live.com': PRESETS.outlook,
  'msn.com': PRESETS.outlook,
  'outlook.in': PRESETS.outlook,
  'hotmail.co.uk': PRESETS.outlook,
  'yahoo.com': PRESETS.yahoo,
  'yahoo.co.in': PRESETS.yahoo,
  'yahoo.in': PRESETS.yahoo,
  'yahoo.co.uk': PRESETS.yahoo,
  'ymail.com': PRESETS.yahoo,
  'rocketmail.com': PRESETS.yahoo,
  'aol.com': PRESETS.aol,
  'icloud.com': PRESETS.icloud,
  'me.com': PRESETS.icloud,
  'mac.com': PRESETS.icloud,
  'zoho.com': PRESETS.zoho,
  'zohomail.com': PRESETS.zoho,
  'zohomail.in': PRESETS.zohoIn,
  'zoho.in': PRESETS.zohoIn,
  'zohomail.eu': PRESETS.zohoEu,
  'yandex.com': PRESETS.yandex,
  'yandex.ru': PRESETS.yandex,
  'fastmail.com': PRESETS.fastmail,
  'fastmail.fm': PRESETS.fastmail,
}

/** MX host suffix → preset, for custom domains. Order matters: first match wins. */
const MX_PRESETS: Array<[RegExp, MailPreset]> = [
  [/(^|\.)(google\.com|googlemail\.com)$/, PRESETS.googleWorkspace],
  [/\.mail\.protection\.outlook\.com$/, PRESETS.microsoft365],
  [/(^|\.)zoho\.in$/, PRESETS.zohoIn],
  [/(^|\.)zoho\.eu$/, PRESETS.zohoEu],
  [/(^|\.)zoho\.com$/, PRESETS.zoho],
  [/(^|\.)titan\.email$/, PRESETS.titan],
  [/(^|\.)secureserver\.net$/, PRESETS.godaddy],
  [/(^|\.)hostinger\.(com|in)$/, PRESETS.hostinger],
  [/(^|\.)messagingengine\.com$/, PRESETS.fastmail],
  [/(^|\.)yandex\.(net|ru)$/, PRESETS.yandex],
]

/** SMTP host → preset, so a manually entered SMTP host also gets IMAP filled in. */
const SMTP_HOST_PRESETS: Record<string, MailPreset> = Object.fromEntries(
  Object.values(PRESETS).map((p) => [p.smtpHost, p]),
)
SMTP_HOST_PRESETS['smtp.office365.com'] = PRESETS.microsoft365
SMTP_HOST_PRESETS['smtp-mail.outlook.com'] = PRESETS.outlook

const EMAIL_RE = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/

export function emailDomain(email: string): string | null {
  const m = EMAIL_RE.exec(email.trim().toLowerCase())
  return m ? m[1] : null
}

export function presetForDomain(domain: string): MailPreset | null {
  return DOMAIN_PRESETS[domain.toLowerCase()] ?? null
}

export function presetFromMxHosts(hosts: string[]): MailPreset | null {
  for (const raw of hosts) {
    const host = raw.toLowerCase().replace(/\.$/, '')
    for (const [re, preset] of MX_PRESETS) if (re.test(host)) return preset
  }
  return null
}

export function presetForSmtpHost(smtpHost: string): MailPreset | null {
  return SMTP_HOST_PRESETS[smtpHost.trim().toLowerCase()] ?? null
}

type MxResolver = (domain: string) => Promise<Array<{ exchange: string; priority: number }>>

/**
 * Email address → provider settings. Known domains resolve instantly; custom
 * domains are looked up via MX (best effort, 4 s cap). Null = unknown provider.
 */
export async function detectMailSettings(
  email: string,
  resolveMx: MxResolver = (d) => dns.resolveMx(d),
): Promise<MailPreset | null> {
  const domain = emailDomain(email)
  if (!domain) return null
  const known = presetForDomain(domain)
  if (known) return known
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('MX lookup timed out')), 4000)),
    ])
    const ordered = [...records].sort((a, b) => a.priority - b.priority).map((r) => r.exchange)
    return presetFromMxHosts(ordered)
  } catch {
    return null
  }
}

/**
 * Google/Yahoo/Apple show app passwords as "abcd efgh ijkl mnop". Strip those
 * display spaces; leave any other password untouched.
 */
export function normalizeAppPassword(password: string): string {
  const trimmed = password.trim()
  return /^[a-z]{4}( [a-z]{4}){3}$/i.test(trimmed) ? trimmed.replace(/ /g, '') : password
}

/** Turns a nodemailer/imapflow failure into something a non-technical user can act on. */
export function friendlyMailError(err: unknown, preset: MailPreset | null, kind: 'SMTP' | 'IMAP' = 'SMTP'): string {
  const e = (err ?? {}) as { code?: string; responseCode?: number; message?: string; authenticationFailed?: boolean }
  const msg = e.message ?? String(err)
  const authFailed =
    e.code === 'EAUTH' || e.responseCode === 535 || e.responseCode === 534 || e.authenticationFailed === true ||
    /auth|credentials|username and password|invalid login|password/i.test(msg)
  if (authFailed) {
    if (preset?.appPasswordUrl) {
      return `${preset.label} rejected the password. Use an app password (not your normal password) — create one at ${preset.appPasswordUrl}`
    }
    return `${preset?.label ?? 'Your mail server'} rejected the email or password. Check them and try again.`
  }
  if (e.code === 'ETIMEDOUT' || e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' || e.code === 'ESOCKET' || e.code === 'ECONNECTION' || /timed? ?out|ENOTFOUND|ECONNREFUSED/i.test(msg)) {
    return `Could not reach the ${kind} server. Check the server name and port in Advanced settings.`
  }
  return `${kind} connection failed: ${msg.slice(0, 200)}`
}
