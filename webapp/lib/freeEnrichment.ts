import * as dns from 'dns'
import { validate } from 'deep-email-validator'
import { fetchWebPage, isSafePublicUrl, searchWebViaExa } from './mcporter'

// Configure robust public DNS (Cloudflare + Google) for reliable MX resolution
try {
  dns.setServers(['1.1.1.1', '8.8.8.8'])
} catch {
  // Ignore if not permitted
}

// ── Types ──────────────────────────────────────────────────────────

export type EnrichmentSource =
  | 'linkedin-profile'
  | 'website-scrape'
  | 'web-osint'
  | 'smtp-verified'
  | 'mx-pattern'

export type EmailType = 'personal' | 'work' | 'generic'

export interface EnrichParams {
  fullName: string
  company?: string | null
  headline?: string | null
  linkedinAbout?: string | null
  linkedinSnippet?: string | null
}

export interface EnrichmentResult {
  email: string | null
  phone: string | null
  domain: string | null
  websiteUrl: string | null
  emailType: EmailType | null
  isPredicted: boolean
  confidence: number // 0 to 100
  source: EnrichmentSource | null
  allEmailsFound: string[]
  allPhonesFound: string[]
}

// ── Constants & Filters ────────────────────────────────────────────

const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in',
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com',
  'me.com', 'proton.me', 'protonmail.com', 'rediffmail.com', 'aol.com',
])

const GENERIC_LOCAL_PARTS = new Set([
  'contact', 'hello', 'hi', 'info', 'sales', 'support', 'team',
  'admin', 'office', 'founder', 'founders', 'ceo', 'help', 'business',
  'partnerships', 'growth', 'marketing', 'inquiries', 'enquiry', 'mail',
])

const JUNK_LOCAL_PARTS = new Set([
  'noreply', 'no-reply', 'donotreply', 'do-not-reply', 'mailer-daemon',
  'postmaster', 'abuse', 'privacy', 'legal', 'dmca', 'security', 'compliance',
  'careers', 'jobs', 'hr', 'press', 'media', 'placeholder', 'yourname',
  'name', 'user', 'email', 'test', 'sample', 'example',
  'jane', 'janedoe', 'jdoe', 'johndoe', 'john.doe', 'jane.doe', 'john',
  'firstname', 'lastname', 'first.last',
])

const LOW_PRIORITY_LOCAL_RE = /(grievance|compliance|escalation|secretarial|helpline|support|noreply|privacy|legal|careers|jobs|hr|feedback|newsletter)/i

const DUMMY_PHONE_PATTERNS = ['9876543210', '1234567890', '0123456789', '8888888888', '9999999999', '0000000000']

const DIRECTORY_BROKER_DOMAINS = [
  'contactout.com', 'adapt.io', 'seamless.ai', 'kaspr.io', 'cognism.com',
  'lead411.com', 'swordfish.ai', 'clay.com', 'hunter.io', 'snov.io',
  'skrapp.io', 'anymailfinder.com', 'getprospect.com', 'rocketreach.co',
  'zoominfo.com', 'lusha.com', 'apollo.io', 'signalhire.com',
]

const JUNK_DOMAINS = Array.from(new Set([
  'example.com', 'example.org', 'domain.com', 'email.com', 'yoursite.com',
  'company.com', 'sentry.io', 'wixpress.com', 'wix.com', 'cloudflare.com',
  'googleapis.com', 'w3.org', 'schema.org', 'localhost', 'linkedin.com',
  ...DIRECTORY_BROKER_DOMAINS,
]))

const SKIP_SITE_HOSTS = Array.from(new Set([
  'linkedin.com', 'licdn.com', 'facebook.com', 'instagram.com', 'twitter.com',
  'x.com', 'youtube.com', 'youtu.be', 'wikipedia.org', 'crunchbase.com',
  'tracxn.com', 'zaubacorp.com', 'tofler.in', 'glassdoor.com', 'glassdoor.co.in',
  'ambitionbox.com', 'naukri.com', 'indeed.com', 'google.com', 'apple.com',
  'play.google.com', 'amazon.com', 'reddit.com', 'quora.com',
  ...DIRECTORY_BROKER_DOMAINS,
]))

const PROFILE_HOSTS = ['linktr.ee', 'bio.site', 'carrd.co', 'about.me', 'topmate.io', 'github.com', 'cal.com']
const NEWS_HOSTS = ['techcrunch.com', 'forbes.com', 'yourstory.com', 'inc42.com', 'economictimes', 'livemint.com', 'bloomberg.com', 'reuters.com', 'businessinsider', 'entrackr.com']

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const PHONE_REGEX = /(?:^|[\s:,(>])((?:\+|00)91[\s.-]?[6-9]\d{4}[\s.-]?\d{5}|(?:\+|00)[1-9]\d{0,2}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,5}[\s.-]?\d{4}|\(?[2-9]\d{2}\)?[\s.-]\d{3}[\s.-]\d{4}|[6-9]\d{9})(?=$|[\s.,;)<])/g

// ── Extractors & Classifiers ───────────────────────────────────────

export interface LeadNameContext {
  firstName?: string
  lastName?: string
}

function isJunkEmail(email: string, leadContext?: LeadNameContext): boolean {
  const lower = email.toLowerCase().trim()
  if (!lower || lower.length > 80 || lower.includes('..')) return true
  if (/\.(png|jpe?g|gif|svg|webp|css|js|woff2?|ico|pdf)$/i.test(lower)) return true

  const atIdx = lower.indexOf('@')
  if (atIdx <= 0) return true
  const local = lower.slice(0, atIdx)
  const domain = lower.slice(atIdx + 1)

  if (local.length < 2) return true // Filters PDF line-wrap fragments like "n@domain.com"
  if (JUNK_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`))) return true

  const f = (leadContext?.firstName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const l = (leadContext?.lastName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const domainMatchesLeadName = (f.length >= 3 && domain.includes(f)) || (l.length >= 3 && domain.includes(l))

  // Specifically reject jane* / john* placeholders unless lead's actual firstName starts with jane / john
  if (/^jane/.test(local)) {
    if (local === 'janedoe' || local === 'jane.doe') {
      return !(f.startsWith('jane') && l.startsWith('doe'))
    }
    return !f.startsWith('jane')
  }
  if (/^john/.test(local)) {
    if (local === 'johndoe' || local === 'john.doe') {
      return !(f.startsWith('john') && l.startsWith('doe'))
    }
    return !f.startsWith('john')
  }
  if (local === 'jdoe' && f.startsWith('j') && l === 'doe') {
    return false
  }

  if (JUNK_LOCAL_PARTS.has(local) && !domainMatchesLeadName) return true
  return false
}

function matchesLeadOrCompanyForWebOsint(
  email: string,
  firstName: string,
  lastName: string,
  company: string,
  requireMatchEvenIfNonWork = false,
): boolean {
  const type = classifyEmail(email)
  if (type !== 'work' && !requireMatchEvenIfNonWork) {
    // Still guard generic web-osint emails when company is known so unrelated site contact@ doesn't leak
    if (type === 'personal') return true
  }

  const [local = '', domain = ''] = email.toLowerCase().split('@')
  const localClean = local.replace(/[^a-z0-9]/g, '')
  const localParts = local.split(/[._+-]/).filter(Boolean)

  const nameTokens = [firstName, ...lastName.split(/\s+/)]
    .map(t => t.toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(t => t.length >= 2)

  const localMatchesName = nameTokens.some(t =>
    t.length >= 3 ? localClean.includes(t) : local === t || localParts.includes(t),
  )

  const companyTokens = company
    .toLowerCase()
    .replace(/\b(inc|ltd|llc|pvt|private|limited|technologies|technology|solutions|corp|corporation|group|llp|co|company)\b/gi, '')
    .split(/[^a-z0-9]+/)
    .filter(t => t.length >= 3)

  const domainBase = domain.split('.')[0] ?? domain
  const domainMatchesCompany = companyTokens.some(t => domainBase.includes(t) || domain.includes(t))

  if (type === 'work' || requireMatchEvenIfNonWork) {
    return localMatchesName || domainMatchesCompany
  }

  // Generic email (info@, contact@, etc.) from web-osint: allow if company is unknown or matches company/name
  if (companyTokens.length > 0) {
    return localMatchesName || domainMatchesCompany
  }
  return true
}

export function extractEmails(rawText: string, html = '', leadContext?: LeadNameContext): string[] {
  const found: string[] = []

  // 1. High-confidence mailto: links from HTML
  if (html) {
    const mailtoMatches = html.matchAll(/href=["']mailto:([^"'?#>\s]+)/gi)
    for (const m of mailtoMatches) {
      try {
        found.push(decodeURIComponent(m[1]).toLowerCase().trim())
      } catch {
        found.push(m[1].toLowerCase().trim())
      }
    }
  }

  // 2. Normalize "name [at] gmail [dot] com" obfuscation used on personal websites
  const normalizedText = rawText.replace(
    /([a-z0-9._%+-]+)\s*[\[(]\s*at\s*[\])]\s*([a-z0-9.-]+)\s*[\[(]\s*dot\s*[\])]\s*([a-z]{2,})/gi,
    '$1@$2.$3',
  )

  const regexMatches = normalizedText.match(EMAIL_REGEX) || []
  for (const em of regexMatches) {
    found.push(em.toLowerCase().trim())
  }

  return Array.from(new Set(found)).filter(em => !isJunkEmail(em, leadContext))
}

export function extractPhones(visibleText: string, html = ''): string[] {
  const rawPhones: string[] = []

  // 1. High-confidence tel: links from HTML
  if (html) {
    const telMatches = html.matchAll(/href=["']tel:([^"'>\s]+)/gi)
    for (const m of telMatches) {
      rawPhones.push(m[1].trim())
    }
  }

  // 2. Visible text only (prevents CSS/SVG/timestamp false positives)
  for (const m of visibleText.matchAll(PHONE_REGEX)) {
    if (m[1]) rawPhones.push(m[1].trim())
  }

  // Dedupe by normalized digits & filter obvious junk numbers
  const seenDigits = new Set<string>()
  const cleanPhones: string[] = []

  for (const p of rawPhones) {
    const normalized = p.replace(/\s+/g, ' ').trim()
    const digits = normalized.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 14) continue
    if (/^(\d)\1{6,}$/.test(digits)) continue
    if (DUMMY_PHONE_PATTERNS.some(d => digits.endsWith(d))) continue
    if (digits.startsWith('2024') || digits.startsWith('2025') || digits.startsWith('2026')) continue

    const dedupeKey = digits.length > 10 ? digits.slice(-10) : digits
    if (seenDigits.has(dedupeKey)) continue

    seenDigits.add(dedupeKey)
    cleanPhones.push(normalized)
  }

  return cleanPhones
}

export function classifyEmail(email: string): EmailType {
  const lower = email.toLowerCase()
  const [local, domain] = lower.split('@')
  if (domain && PERSONAL_EMAIL_DOMAINS.has(domain)) return 'personal'
  if (local && GENERIC_LOCAL_PARTS.has(local)) return 'generic'
  return 'work'
}

function rankEmailForLead(email: string, firstName: string, lastName: string): number {
  const lower = email.toLowerCase()
  const [local, domain] = lower.split('@')
  const f = firstName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const l = lastName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const type = classifyEmail(lower)

  let score = 0
  if (f.length >= 2 && local.includes(f)) score += 60
  if (l.length >= 2 && local.includes(l)) score += 30

  if (type === 'work' && !LOW_PRIORITY_LOCAL_RE.test(local)) score += 40
  else if (type === 'personal') score += 35
  else if (['founder', 'founders', 'ceo', 'hello', 'hi', 'contact', 'info'].includes(local)) score += 20
  else if (LOW_PRIORITY_LOCAL_RE.test(local)) score -= 10
  else score += 5

  // Slight boost if domain isn't overly long/obscure
  if (domain && domain.length < 25) score += 5
  return score
}

// ── URL Discovery & Website Scraping ───────────────────────────────

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'<>)\]]+/gi) || []
  return Array.from(
    new Set(
      matches
        .map(u => u.replace(/[.,;:!?)]+$/, ''))
        .filter(isSafePublicUrl),
    ),
  )
}

function isUsefulWebsite(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname.toLowerCase()
    if (/\.(pdf|docx?|xlsx?|csv|zip|png|jpe?g|svg)$/i.test(parsed.pathname)) return false
    return !SKIP_SITE_HOSTS.some(s => host === s || host.endsWith(`.${s}`))
  } catch {
    return false
  }
}

function scoreWebsiteCandidate(
  urlStr: string,
  firstName: string,
  lastName: string,
  company: string,
  fromProfile: boolean,
): number {
  try {
    const parsed = new URL(urlStr)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const fullLower = urlStr.toLowerCase()
    let score = fromProfile ? 40 : 10

    const f = firstName.toLowerCase().replace(/[^a-z0-9]/g, '')
    const l = lastName.toLowerCase().replace(/[^a-z0-9]/g, '')
    const companyWords = company
      .toLowerCase()
      .replace(/\b(inc|ltd|llc|pvt|private|limited|technologies|solutions|corp|corporation|group|llp)\b/gi, '')
      .split(/\s+/)
      .filter(w => w.length >= 3)

    if (companyWords.some(w => host.includes(w))) score += 55
    if (f.length >= 3 && host.includes(f)) score += 45
    if (l.length >= 3 && host.includes(l)) score += 30
    if (PROFILE_HOSTS.some(p => host === p || host.endsWith(`.${p}`))) score += 35
    if (/^(resources|cdn|assets|docs|status|support|help|blog)\./i.test(host)) score -= 20
    if (host.split('.').length === 2) score += 10
    if (NEWS_HOSTS.some(n => host.includes(n))) score -= 35
    if (fullLower.includes('/contact') || fullLower.includes('/about')) score += 10

    return score
  } catch {
    return -100
  }
}

function discoverContactLinks(homepageHtml: string, baseUrl: string): string[] {
  const baseOrigin = new URL(baseUrl).origin
  const host = new URL(baseUrl).hostname.toLowerCase()

  // Do not synthesize /contact on link-in-bio / GitHub profile hosts
  if (PROFILE_HOSTS.some(p => host === p || host.endsWith(`.${p}`))) {
    return []
  }

  const urls = new Set<string>([`${baseOrigin}/contact`, `${baseOrigin}/about`])
  const hrefMatches = homepageHtml.matchAll(/href=["']([^"'#]+)["']/gi)

  for (const m of hrefMatches) {
    const href = m[1].trim()
    if (!/(contact|about|reach|get-in-touch|team)/i.test(href)) continue
    try {
      const resolved = new URL(href, baseOrigin)
      if (resolved.origin === baseOrigin) {
        urls.add(resolved.href)
      }
    } catch {
      // Ignore malformed relative hrefs
    }
  }

  // Keep max 3 subpages (prioritize contact before about)
  return Array.from(urls)
    .filter(u => u !== baseUrl && u !== `${baseOrigin}/`)
    .sort((a, b) => (a.includes('contact') ? -1 : b.includes('contact') ? 1 : 0))
    .slice(0, 3)
}

async function scrapeWebsiteForContacts(
  candidateUrl: string,
  leadContext?: LeadNameContext,
): Promise<{ emails: string[]; phones: string[]; originUrl: string; domain: string } | null> {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(candidateUrl)
  } catch {
    return null
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '')
  const isProfileSite = PROFILE_HOSTS.some(p => host === p || host.endsWith(`.${p}`))
  const entryUrl = isProfileSite ? candidateUrl : parsedUrl.origin

  const home = await fetchWebPage(entryUrl)
  if (!home) return null

  const emails = new Set(extractEmails(home.text, home.html, leadContext))
  const phones = new Set(extractPhones(home.text, home.html))

  // Crawl discovered /contact and /about pages concurrently
  const subUrls = discoverContactLinks(home.html, home.finalUrl)
  if (subUrls.length > 0) {
    const subPages = await Promise.allSettled(subUrls.map(u => fetchWebPage(u)))
    for (const res of subPages) {
      if (res.status === 'fulfilled' && res.value) {
        for (const em of extractEmails(res.value.text, res.value.html, leadContext)) emails.add(em)
        for (const ph of extractPhones(res.value.text, res.value.html)) phones.add(ph)
      }
    }
  }

  return {
    emails: Array.from(emails),
    phones: Array.from(phones),
    originUrl: isProfileSite ? entryUrl : new URL(home.finalUrl).origin,
    domain: isProfileSite ? '' : new URL(home.finalUrl).hostname.toLowerCase().replace(/^www\./, ''),
  }
}

// ── Domain & Email Pattern Fallbacks (Last Resort Only) ─────────────

export function guessCompanyDomain(company: string): string {
  const clean = company
    .toLowerCase()
    .replace(/\b(inc|ltd|llc|pvt|private|limited|technologies|solutions|corp|corporation|group|llp)\b/gi, '')
    .replace(/[^a-z0-9]/g, '')
    .trim()

  return clean ? `${clean}.com` : ''
}

export function generateEmailPatterns(firstName: string, lastName: string, domain: string): string[] {
  const f = firstName.toLowerCase().replace(/[^a-z0-9]/g, '')
  const l = (lastName || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!f || !domain) return []

  if (l) {
    return [
      `${f}.${l}@${domain}`,
      `${f}@${domain}`,
      `${f}${l}@${domain}`,
      `${f[0]}${l}@${domain}`,
      `${f}.${l[0]}@${domain}`,
      `${l}.${f}@${domain}`,
    ]
  }
  return [`${f}@${domain}`, `contact@${domain}`]
}

export async function checkEmailValidity(
  email: string,
): Promise<{ isValid: boolean; hasMx: boolean; isSmtpValid: boolean }> {
  try {
    const checkPromise = validate({
      email,
      validateRegex: true,
      validateMx: true,
      validateTypo: true,
      validateDisposable: true,
      validateSMTP: !process.env.VERCEL, // Cloud/Vercel port 25 block karta hai, wahan fast MX check chalega
    })

    const timeout = new Promise<null>(resolve => setTimeout(() => resolve(null), 2500))
    const res = await Promise.race([checkPromise, timeout])
    if (!res) return { isValid: false, hasMx: true, isSmtpValid: false }

    return {
      isValid: res.valid === true,
      hasMx: res.validators.mx?.valid === true,
      isSmtpValid: res.validators.smtp?.valid === true,
    }
  } catch {
    return { isValid: false, hasMx: false, isSmtpValid: false }
  }
}

// ── Exa Web & Website Search ───────────────────────────────────────

async function runExaContactDiscovery(
  fullName: string,
  firstName: string,
  lastName: string,
  company: string,
  headline: string,
): Promise<{ emails: string[]; phones: string[]; candidateUrls: string[] }> {
  const emails = new Set<string>()
  const phones = new Set<string>()
  const candidateUrls: string[] = []
  const leadContext: LeadNameContext = { firstName, lastName }

  const queries: string[] = []
  if (company) {
    queries.push(`${fullName} ${company} email OR contact OR gmail OR phone`)
    queries.push(`${company} official website contact`)
  } else {
    const roleHint = headline.split(/[|•\-–]/)[0]?.trim().slice(0, 40) || ''
    queries.push(`${fullName} ${roleHint} website OR portfolio OR gmail OR email OR contact`)
  }

  const searches = await Promise.allSettled(
    queries.map((q, idx) => searchWebViaExa(q, idx === 0 ? 5 : 3)),
  )

  for (const res of searches) {
    if (res.status !== 'fulfilled') continue
    for (const item of res.value) {
      let fromBrokerHost = false
      if (item.url) {
        try {
          const itemHost = new URL(item.url).hostname.toLowerCase()
          fromBrokerHost = DIRECTORY_BROKER_DOMAINS.some(d => itemHost === d || itemHost.endsWith(`.${d}`))
        } catch {
          // ignore malformed URL
        }
        if (isUsefulWebsite(item.url)) {
          candidateUrls.push(item.url)
        }
      }
      const combined = `${item.title}\n${item.snippet}`
      for (const u of extractUrlsFromText(item.snippet)) {
        if (isUsefulWebsite(u)) candidateUrls.push(u)
      }
      for (const em of extractEmails(combined, '', leadContext)) {
        if (matchesLeadOrCompanyForWebOsint(em, firstName, lastName, company, fromBrokerHost)) {
          emails.add(em)
        }
      }
      if (!fromBrokerHost) {
        for (const ph of extractPhones(combined)) phones.add(ph)
      }
    }
  }

  return {
    emails: Array.from(emails),
    phones: Array.from(phones),
    candidateUrls: Array.from(new Set(candidateUrls)),
  }
}

// ── Main Master Function: enrichLeadFree ────────────────────────────

export async function enrichLeadFree(params: EnrichParams): Promise<EnrichmentResult> {
  const {
    fullName,
    company = '',
    headline = '',
    linkedinAbout = '',
    linkedinSnippet = '',
  } = params

  const parts = fullName.trim().split(/\s+/)
  const firstName = parts[0] || ''
  const lastName = parts.slice(1).join(' ') || ''
  const companyStr = (company ?? '').trim()
  const headlineStr = (headline ?? '').trim()
  const leadContext: LeadNameContext = { firstName, lastName }

  // 1. Scan existing LinkedIn profile text first (instant, zero network cost)
  const profileText = [headlineStr, linkedinAbout ?? '', linkedinSnippet ?? ''].filter(Boolean).join('\n')
  const profileEmails = extractEmails(profileText, '', leadContext)
  const profilePhones = extractPhones(profileText)
  const profileUrls = extractUrlsFromText(profileText).filter(isUsefulWebsite)

  // 2. Discover websites & public contacts via Exa (runs even if company is missing!)
  const exaData = await runExaContactDiscovery(fullName, firstName, lastName, companyStr, headlineStr)

  // Rank candidate websites (profile links boosted, news articles demoted)
  const allCandidateUrls = [
    ...profileUrls.map(u => ({ url: u, fromProfile: true })),
    ...exaData.candidateUrls.map(u => ({ url: u, fromProfile: false })),
  ]

  const dedupedUrls = new Map<string, { url: string; score: number }>()
  for (const item of allCandidateUrls) {
    try {
      const originKey = PROFILE_HOSTS.some(p => item.url.includes(p))
        ? item.url
        : new URL(item.url).origin
      const score = scoreWebsiteCandidate(item.url, firstName, lastName, companyStr, item.fromProfile)
      const prev = dedupedUrls.get(originKey)
      if (!prev || score > prev.score) {
        dedupedUrls.set(originKey, { url: item.url, score })
      }
    } catch {
      // Ignore malformed URLs
    }
  }

  const topWebsites = Array.from(dedupedUrls.values())
    .filter(w => w.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)

  // 3. Scrape top candidate websites (/ + /contact + /about) concurrently
  const siteEmails: string[] = []
  const sitePhones: string[] = []
  let discoveredWebsiteUrl: string | null = topWebsites[0]?.url ?? null
  let discoveredDomain: string | null = null

  if (topWebsites.length > 0) {
    const scrapeResults = await Promise.allSettled(
      topWebsites.map(w => scrapeWebsiteForContacts(w.url, leadContext)),
    )
    for (const res of scrapeResults) {
      if (res.status === 'fulfilled' && res.value) {
        const scraped = res.value
        if (!discoveredDomain && scraped.domain) discoveredDomain = scraped.domain
        if (scraped.emails.length > 0 || scraped.phones.length > 0) {
          discoveredWebsiteUrl = scraped.originUrl
        }
        siteEmails.push(...scraped.emails)
        sitePhones.push(...scraped.phones)
      }
    }
  }

  // Merge all REAL fetched emails & phones
  const fetchedEmailSources = new Map<string, EnrichmentSource>()
  for (const em of profileEmails) fetchedEmailSources.set(em, 'linkedin-profile')
  for (const em of siteEmails) {
    if (!fetchedEmailSources.has(em)) fetchedEmailSources.set(em, 'website-scrape')
  }
  for (const em of exaData.emails) {
    if (!fetchedEmailSources.has(em) && matchesLeadOrCompanyForWebOsint(em, firstName, lastName, companyStr)) {
      fetchedEmailSources.set(em, 'web-osint')
    }
  }

  const rankedFetchedEmails = Array.from(fetchedEmailSources.keys()).sort(
    (a, b) => rankEmailForLead(b, firstName, lastName) - rankEmailForLead(a, firstName, lastName),
  )

  const allPhones = Array.from(new Set([...profilePhones, ...sitePhones, ...exaData.phones]))

  // If we fetched a real email (LinkedIn bio, website, or Exa web), return immediately without guessing!
  if (rankedFetchedEmails.length > 0) {
    const bestEmail = rankedFetchedEmails[0]
    const bestSource = fetchedEmailSources.get(bestEmail) ?? 'web-osint'
    const type = classifyEmail(bestEmail)

    return {
      email: bestEmail,
      phone: allPhones[0] ?? null,
      domain: discoveredDomain || (type !== 'personal' ? bestEmail.split('@')[1] : null),
      websiteUrl: discoveredWebsiteUrl,
      emailType: type,
      isPredicted: false,
      confidence: bestSource === 'linkedin-profile' ? 95 : bestSource === 'website-scrape' ? 90 : 82,
      source: bestSource,
      allEmailsFound: rankedFetchedEmails,
      allPhonesFound: allPhones,
    }
  }

  // 4. Last Resort Fallback: Pattern Guess + SMTP/MX verification
  const domain = discoveredDomain || (companyStr ? guessCompanyDomain(companyStr) : '')
  let smtpVerifiedEmail: string | null = null
  let mxBestCandidate: string | null = null

  if (domain && firstName) {
    const patterns = generateEmailPatterns(firstName, lastName, domain)
    for (const candidate of patterns.slice(0, 3)) {
      const check = await checkEmailValidity(candidate)
      if (check.isSmtpValid) {
        smtpVerifiedEmail = candidate
        break
      }
      if (check.hasMx && !mxBestCandidate) {
        mxBestCandidate = candidate
      }
    }
  }

  const predictedEmail = smtpVerifiedEmail ?? mxBestCandidate

  return {
    email: predictedEmail,
    phone: allPhones[0] ?? null,
    domain: domain || null,
    websiteUrl: discoveredWebsiteUrl,
    emailType: predictedEmail ? 'work' : null,
    isPredicted: Boolean(predictedEmail),
    confidence: smtpVerifiedEmail ? 85 : mxBestCandidate ? 55 : 0,
    source: smtpVerifiedEmail ? 'smtp-verified' : mxBestCandidate ? 'mx-pattern' : null,
    allEmailsFound: predictedEmail ? [predictedEmail] : [],
    allPhonesFound: allPhones,
  }
}
