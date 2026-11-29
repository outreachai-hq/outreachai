import { exec } from 'child_process'
import { promisify } from 'util'

const execAsync = promisify(exec)

// ── Types ──────────────────────────────────────────────────────────

export interface ExaResult {
  title: string
  url: string
  snippet: string
  publishedDate?: string
  author?: string
}

export interface LinkedInPerson {
  fullName: string
  headline: string
  location: string
  profileUrl: string
  snippet?: string
}

export interface ParsedProfile {
  headline: string
  company: string | null
  location: string
  about: string | null
}

// ── Core: run mcporter CLI ─────────────────────────────────────────

export async function runMcporter(command: string): Promise<string> {
  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      shell: 'powershell.exe',
    })
    if (stderr && !stdout) console.error('[mcporter stderr]', stderr)
    return stdout.trim()
  } catch (error: unknown) {
    const err = error as Error & { stderr?: string }
    console.error('[mcporter error]', err.message)
    throw new Error(`mcporter command failed: ${err.stderr || err.message}`)
  }
}

// ── JSON parser (extracts JSON from mixed output) ──────────────────

function tryParseJson(raw: string): unknown | null {
  const match = raw.match(/\[[\s\S]*\]|\{[\s\S]*\}/)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch { return null }
}

// ── Text parser (Title: ... URL: ... --- blocks) ───────────────────

function parseTextOutput(raw: string): ExaResult[] {
  return raw.split(/\n---\n/).reduce<ExaResult[]>((acc, block) => {
    const title = block.match(/^Title:\s*(.+)$/m)?.[1]?.trim()
    const url = block.match(/^URL:\s*(.+)$/m)?.[1]?.trim()
    if (!title || !url) return acc

    const highlightsIdx = block.indexOf('Highlights:')
    const snippet = highlightsIdx !== -1
      ? block.substring(highlightsIdx + 'Highlights:'.length).trim()
      : ''

    const author = block.match(/^Author:\s*(.+)$/m)?.[1]?.trim()

    acc.push({
      title,
      url,
      snippet,
      publishedDate: block.match(/^Published:\s*(.+)$/m)?.[1]?.trim(),
      author: author && author !== 'N/A' ? author : undefined,
    })
    return acc
  }, [])
}

// ── Map raw JSON item → ExaResult ──────────────────────────────────
// Single mapper to avoid DRY violations between JSON array/object paths

function toExaResult(item: Record<string, unknown>): ExaResult {
  return {
    title: String(item.title ?? ''),
    url: String(item.url ?? ''),
    snippet: String(item.snippet ?? item.text ?? ''),
    publishedDate: item.publishedDate ? String(item.publishedDate) : undefined,
    author: item.author ? String(item.author) : undefined,
  }
}

// ── Extract profile data from snippet text ─────────────────────────

export function extractProfileFromSnippet(snippet: string): ParsedProfile {
  const lines = snippet.split('\n').map(l => l.trim()).filter(Boolean)

  let headline = ''
  let location = ''
  let foundName = false
  const skipPattern = /connections|followers/i

  for (const line of lines) {
    if (line.startsWith('# ')) { foundName = true; continue }
    if (!foundName) continue

    // First meaningful line after name = headline
    if (!headline) {
      if (skipPattern.test(line)) continue
      headline = line
      continue
    }
    // Second meaningful line = location
    if (!location) {
      if (/\([A-Z]{2}\)/.test(line)) {
        location = line.replace(/\(.*?\)/g, '').trim()
      } else if (!skipPattern.test(line) && !line.startsWith('#')) {
        location = line
      }
      if (location) break // done parsing header
    }
  }

  // About section
  const about = snippet.match(/## About\s*\n([\s\S]*?)(?=\n##|\n\||\n###|$)/)?.[1]
    ?.trim().substring(0, 500) ?? null

  // Company from headline
  const company = extractCompanyFromHeadline(headline)

  return { headline, company, location, about }
}

function extractCompanyFromHeadline(headline: string): string | null {
  const patterns = [
    /(?:at|@)\s+(.+?)(?:\s*[-–|•]|$)/i,
    /(?:,\s+)([A-Z][A-Za-z0-9\s&.]+?)(?:\s*[-–|•]|$)/,
    /(?:Co-?\s*[Ff]ounder)\s+(.+?)(?:\s*[-–|•]|$)/,
  ]
  for (const p of patterns) {
    const m = headline.match(p)
    if (m) return m[1].trim().replace(/\s*\|.*$/, '')
  }
  return null
}

// ── Exa AI Search ──────────────────────────────────────────────────

export async function searchExaForLeads(query: string, numResults = 10): Promise<ExaResult[]> {
  const cmd = `mcporter call exa.web_search_exa query="${query.replace(/"/g, '\\"')} site:linkedin.com/in" numResults=${numResults}`
  const raw = await runMcporter(cmd)

  // Try JSON first (array or { results: [...] })
  const parsed = tryParseJson(raw)
  if (Array.isArray(parsed)) return parsed.map(toExaResult)
  if (parsed && typeof parsed === 'object' && 'results' in (parsed as Record<string, unknown>)) {
    return ((parsed as Record<string, unknown>).results as Record<string, unknown>[]).map(toExaResult)
  }

  // Fallback: structured text
  return parseTextOutput(raw)
}

// ── LinkedIn People Search ─────────────────────────────────────────

export async function searchLinkedInPeople(
  keywords: string,
  location?: string,
  limit = 10,
): Promise<LinkedInPerson[]> {
  let cmd = `mcporter call linkedin.search_people keywords="${keywords.replace(/"/g, '\\"')}"`
  if (location) cmd += ` location="${location.replace(/"/g, '\\"')}"`

  const raw = await runMcporter(cmd)
  const parsed = tryParseJson(raw)

  if (Array.isArray(parsed)) {
    return parsed.slice(0, limit).map((item: Record<string, unknown>) => ({
      fullName: String(item.full_name ?? item.fullName ?? item.name ?? ''),
      headline: String(item.headline ?? item.title ?? ''),
      location: String(item.location ?? ''),
      profileUrl: String(item.profile_url ?? item.profileUrl ?? item.linkedin_url ?? item.url ?? ''),
      snippet: item.snippet ? String(item.snippet) : undefined,
    }))
  }

  // Fallback: text → LinkedInPerson
  return parseTextOutput(raw).slice(0, limit).map(r => {
    const lines = r.snippet.split('\n').filter(l => l.trim() && !l.startsWith('#'))
    return {
      fullName: r.title,
      headline: lines[0] ?? '',
      location: lines[1]?.replace(/\(.*?\)/g, '').trim() ?? '',
      profileUrl: r.url,
      snippet: r.snippet.substring(0, 300),
    }
  })
}

// ── LinkedIn Profile Fetch ─────────────────────────────────────────

export async function getLinkedInProfile(username: string): Promise<Record<string, unknown> | null> {
  const raw = await runMcporter(
    `mcporter call linkedin.get_person_profile linkedin_username="${username}" sections="experience,education,skills"`,
  )
  const parsed = tryParseJson(raw)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
}

// ── Utilities ──────────────────────────────────────────────────────

export function extractLinkedInUsername(url: string): string | null {
  return url.match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? null
}

export async function readProfileViaJina(linkedinUrl: string): Promise<string> {
  const res = await fetch(`https://r.jina.ai/${linkedinUrl}`, {
    headers: { Accept: 'text/plain' },
  })
  if (!res.ok) throw new Error(`Jina reader failed: ${res.status}`)
  return res.text()
}
