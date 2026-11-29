import * as dns from 'dns'
import { validate } from 'deep-email-validator'
import { runMcporter } from './mcporter'

// Configure robust public DNS (Cloudflare + Google) for reliable MX resolution
try {
  dns.setServers(['1.1.1.1', '8.8.8.8'])
} catch {
  // Ignore if not permitted
}

// ── Types ──────────────────────────────────────────────────────────

export interface EnrichmentResult {
  email: string | null
  phone: string | null
  domain: string | null
  confidence: number // 0 to 100
  source: 'smtp-verified' | 'web-osint' | 'mx-pattern' | null
  allEmailsFound: string[]
}

// ── Helper 1: Clean company name into domain ───────────────────────
// e.g. "Snapdeal, Inc." -> "snapdeal.com", "Infosys Ltd" -> "infosys.com"

export function guessCompanyDomain(company: string): string {
  let clean = company
    .toLowerCase()
    .replace(/\b(inc|ltd|llc|pvt|private|limited|technologies|solutions|corp|corporation|group)\b/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .trim()

  if (!clean) return ''
  return `${clean}.com`
}

// ── Helper 2: Generate common corporate email patterns ─────────────

export function generateEmailPatterns(firstName: string, lastName: string, domain: string): string[] {
  const f = firstName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const l = (lastName || '').toLowerCase().replace(/[^a-z0-9]/g, '')

  if (!f || !domain) return []

  const patterns: string[] = []

  if (l) {
    patterns.push(`${f}.${l}@${domain}`) // john.doe@company.com (Most common)
    patterns.push(`${f}@${domain}`)      // john@company.com
    patterns.push(`${f}${l}@${domain}`)   // johndoe@company.com
    patterns.push(`${f[0]}${l}@${domain}`) // jdoe@company.com
    patterns.push(`${f}.${l[0]}@${domain}`) // john.d@company.com
    patterns.push(`${l}.${f}@${domain}`) // doe.john@company.com
  } else {
    patterns.push(`${f}@${domain}`)
    patterns.push(`contact@${domain}`)
  }

  return patterns
}

// ── Helper 3: Validate Email with deep-email-validator ──────────────

export async function checkEmailValidity(email: string): Promise<{ isValid: boolean; hasMx: boolean; isSmtpValid: boolean }> {
  try {
    const res = await validate({
      email,
      validateRegex: true,
      validateMx: true,
      validateTypo: true,
      validateDisposable: true,
      validateSMTP: true,
    })

    const hasMx = res.validators.mx?.valid === true
    const isSmtpValid = res.validators.smtp?.valid === true
    const isValid = res.valid === true

    return { isValid, hasMx, isSmtpValid }
  } catch {
    return { isValid: false, hasMx: false, isSmtpValid: false }
  }
}

// ── Helper 4: OSINT Web Search for Phone & Email (via Exa) ─────────

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
// Matches Indian (+91 / 10 digits) & International phone formats
const PHONE_REGEX = /(?:(?:\+|00)91[\s-]?)?[6-9]\d{9}|(?:\+?1[\s-]?)?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{4}/g

export async function searchWebForContacts(
  fullName: string,
  company: string
): Promise<{ emails: string[]; phones: string[] }> {
  const query = `"${fullName}" "${company}" contact OR email OR phone`
  const cmd = `mcporter call exa.web_search_exa query="${query}" numResults=3`

  try {
    const raw = await runMcporter(cmd)

    // Extract all emails
    const emailMatches = raw.match(EMAIL_REGEX) || []
    // Filter out generic irrelevant emails
    const filteredEmails = Array.from(new Set(emailMatches)).filter(
      (em) => !em.endsWith('.png') && !em.endsWith('.jpg') && !em.includes('example.com') && !em.includes('sentry')
    )

    // Extract all phones
    const phoneMatches = raw.match(PHONE_REGEX) || []
    const filteredPhones = Array.from(new Set(phoneMatches.map((p) => p.trim()))).filter(
      (p) => p.length >= 10 && !p.startsWith('202') // filter out year numbers like 2026
    )

    return { emails: filteredEmails, phones: filteredPhones }
  } catch (err) {
    console.warn('[freeEnrichment] Exa OSINT search warning:', err)
    return { emails: [], phones: [] }
  }
}

// ── Main Master Function: enrichLeadFree ────────────────────────────

export async function enrichLeadFree(params: {
  fullName: string
  company?: string | null
}): Promise<EnrichmentResult> {
  const { fullName, company = '' } = params

  const parts = fullName.trim().split(/\s+/)
  const firstName = parts[0] || ''
  const lastName = parts.slice(1).join(' ') || ''

  const result: EnrichmentResult = {
    email: null,
    phone: null,
    domain: null,
    confidence: 0,
    source: null,
    allEmailsFound: [],
  }

  // 1. Parallel Task: OSINT search on Exa (Phone number + Public Web Emails)
  const osintPromise = company ? searchWebForContacts(fullName, company) : Promise.resolve({ emails: [], phones: [] })

  // 2. Email Permutation + SMTP/MX check
  const domain = company ? guessCompanyDomain(company) : ''
  result.domain = domain || null

  let smtpVerifiedEmail: string | null = null
  let mxBestCandidate: string | null = null

  if (domain && firstName) {
    const patterns = generateEmailPatterns(firstName, lastName, domain)

    // Test first 3 most likely patterns (to stay fast)
    for (const emailCandidate of patterns.slice(0, 3)) {
      const check = await checkEmailValidity(emailCandidate)

      if (check.isSmtpValid) {
        smtpVerifiedEmail = emailCandidate
        break
      }
      if (check.hasMx && !mxBestCandidate) {
        mxBestCandidate = emailCandidate
      }
    }
  }

  // 3. Await OSINT Search results
  const osint = await osintPromise

  if (osint.phones.length > 0) {
    result.phone = osint.phones[0]
  }

  // Merge discovered emails
  const allEmails = [...(smtpVerifiedEmail ? [smtpVerifiedEmail] : []), ...osint.emails, ...(mxBestCandidate ? [mxBestCandidate] : [])]
  result.allEmailsFound = Array.from(new Set(allEmails))

  // Determine final best email & confidence
  if (smtpVerifiedEmail) {
    result.email = smtpVerifiedEmail
    result.source = 'smtp-verified'
    result.confidence = 95
  } else if (osint.emails.length > 0) {
    result.email = osint.emails[0]
    result.source = 'web-osint'
    result.confidence = 80
  } else if (mxBestCandidate) {
    result.email = mxBestCandidate
    result.source = 'mx-pattern'
    result.confidence = 65
  }

  return result
}
