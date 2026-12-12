// Query sharding for the LinkedIn Lead Finder.
//
// Exa's MCP search caps one call at 100 results and has no offset/cursor, so
// asking the same query twice returns the same people. To collect a few
// hundred leads we instead fan out into "shards": the base query plus
// variations (cities inside the requested region, role synonyms) that each
// surface a different slice of LinkedIn. The caller runs shards one by one
// until it has enough new (deduplicated) leads.

const REGION_CITIES: Record<string, string[]> = {
  india: ['Bengaluru', 'Mumbai', 'Delhi NCR', 'Hyderabad', 'Pune', 'Chennai', 'Gurugram', 'Noida', 'Ahmedabad', 'Kolkata', 'Jaipur', 'Chandigarh', 'Kochi', 'Indore'],
  'united states': ['San Francisco', 'New York', 'Austin', 'Seattle', 'Boston', 'Los Angeles', 'Chicago', 'Denver', 'Atlanta', 'Miami'],
  'united kingdom': ['London', 'Manchester', 'Edinburgh', 'Birmingham', 'Bristol', 'Cambridge', 'Leeds'],
  canada: ['Toronto', 'Vancouver', 'Montreal', 'Ottawa', 'Calgary', 'Waterloo'],
  germany: ['Berlin', 'Munich', 'Hamburg', 'Frankfurt', 'Cologne', 'Stuttgart'],
  australia: ['Sydney', 'Melbourne', 'Brisbane', 'Perth', 'Adelaide'],
  uae: ['Dubai', 'Abu Dhabi', 'Sharjah'],
  singapore: ['Singapore'],
  europe: ['London', 'Berlin', 'Paris', 'Amsterdam', 'Stockholm', 'Madrid', 'Dublin', 'Zurich', 'Lisbon', 'Warsaw'],
}

const REGION_ALIASES: Record<string, string> = {
  us: 'united states', usa: 'united states', america: 'united states', 'united states of america': 'united states',
  uk: 'united kingdom', britain: 'united kingdom', england: 'united kingdom', 'great britain': 'united kingdom',
  'united arab emirates': 'uae', dubai: 'uae', eu: 'europe', bharat: 'india',
}

const ROLE_SYNONYMS: Array<[RegExp, string[]]> = [
  [/\bcto\b|chief technology/i, ['CTO', 'Chief Technology Officer', 'VP Engineering', 'Head of Engineering', 'Technical Co-founder']],
  [/\bceo\b|chief executive/i, ['CEO', 'Chief Executive Officer', 'Founder', 'Co-founder', 'Managing Director']],
  [/founder/i, ['Founder', 'Co-founder', 'CEO', 'Founder & CEO']],
  [/\bcmo\b|chief marketing|head of marketing|vp marketing/i, ['CMO', 'Head of Marketing', 'VP Marketing', 'Marketing Director', 'Growth Lead']],
  [/vp sales|head of sales|sales director|\bcro\b|chief revenue/i, ['VP Sales', 'Head of Sales', 'Sales Director', 'Chief Revenue Officer', 'Business Development Head']],
  [/product/i, ['Head of Product', 'VP Product', 'Product Director', 'Chief Product Officer']],
  [/\bhr\b|human resources|talent|recruit/i, ['HR Head', 'Talent Acquisition Lead', 'Head of People', 'HR Director']],
]

/** Normalise a free-text region into one of our known keys, or null. */
function regionKey(region: string): string | null {
  const r = region.trim().toLowerCase()
  if (!r) return null
  if (REGION_CITIES[r]) return r
  if (REGION_ALIASES[r]) return REGION_ALIASES[r]
  return null
}

/**
 * Builds the ordered list of extra search hints to try after the base query.
 * Each entry is appended to the search query (never to the ICP used for
 * scoring), so a city shard still scores against the user's original region.
 * The first shard is always '' (= the plain base query).
 */
export function buildQueryShards(targetRole: string, targetRegion: string, max = 30): string[] {
  const shards: string[] = ['']
  const seen = new Set<string>([''])
  const add = (s: string) => {
    const key = s.trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    shards.push(s.trim())
  }

  // Cities first — they give the most non-overlapping result sets.
  const key = regionKey(targetRegion)
  if (key) for (const city of REGION_CITIES[key]) add(city)

  // Then role synonyms (skip ones identical to what the user typed).
  const role = targetRole.trim().toLowerCase()
  for (const [pattern, synonyms] of ROLE_SYNONYMS) {
    if (!pattern.test(targetRole)) continue
    for (const syn of synonyms) if (syn.toLowerCase() !== role) add(syn)
  }

  // Finally generic company-stage angles that pull different profiles.
  for (const angle of ['startup', 'SaaS', 'B2B', 'enterprise', 'Series A', 'bootstrapped']) add(angle)

  return shards.slice(0, max)
}

/**
 * Canonical form of a LinkedIn profile URL for deduplication:
 * lowercase host+path, no query/hash, no trailing slash, country subdomain
 * (in.linkedin.com) folded into www.linkedin.com.
 */
export function normalizeProfileUrl(url: string): string {
  const trimmed = url.trim()
  try {
    const u = new URL(trimmed)
    const host = u.hostname.toLowerCase().replace(/^[a-z]{2,3}\.linkedin\.com$/, 'www.linkedin.com').replace(/^linkedin\.com$/, 'www.linkedin.com')
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, '').toLowerCase()
    return `https://${host}${path}`
  } catch {
    return trimmed.replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase()
  }
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Makes scraped text safe to store: strips NUL bytes and unpaired UTF-16
 * surrogates (which make Prisma reject the whole query with "unexpected end
 * of hex escape") and truncates by code point so an emoji is never cut in half.
 * Returns null for empty results.
 */
export function cleanProspectText(value: string | null | undefined, maxChars?: number): string | null {
  if (!value) return null
  let text = value.replace(/\u0000/g, '').replace(LONE_SURROGATE, '')
  if (maxChars !== undefined) {
    const chars = Array.from(text)
    if (chars.length > maxChars) text = chars.slice(0, maxChars).join('')
  }
  text = text.trim()
  return text || null
}
