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

function sanitizePsQuery(query: string): string {
  // Strip quotes/shell metacharacters that break PowerShell .cmd argument passing
  const clean = query.replace(/["'`$\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  return `'${clean}'`
}

export async function runMcporter(command: string): Promise<string> {
  if (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL)) {
    throw new Error('Local mcporter CLI is disabled in production')
  }
  try {
    const { stdout, stderr } = await execAsync(command, {
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      shell: process.platform === 'win32' ? 'powershell.exe' : '/bin/sh',
    })
    if (stderr && !stdout) console.error('[mcporter stderr]', stderr)
    return stdout.trim()
  } catch (error: unknown) {
    const err = error as Error & { stderr?: string }
    console.error('[mcporter error]', err.message)
    throw new Error(`mcporter command failed: ${err.stderr || err.message}`)
  }
}
async function callExaMcpHttp(query: string, numResults: number): Promise<string> {
  const res = await fetch('https://mcp.exa.ai/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'web_search_exa',
        arguments: { query: query.trim(), numResults },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  })

  if (!res.ok) throw new Error(`Exa MCP HTTP failed: ${res.status}`)

  const raw = await res.text()
  // SSE response ("data: {...}") ya normal JSON dono handle karta hai
  const dataLine = raw.split(/\r?\n/).reverse().find(l => l.startsWith('data:'))
  const payload = JSON.parse(dataLine ? dataLine.slice(5).trim() : raw)

  if (payload?.error) throw new Error(payload.error.message || 'Exa MCP error')

  const content = payload?.result?.content
  if (Array.isArray(content)) {
    return content.map((c: { text?: string }) => c?.text ?? '').filter(Boolean).join('\n')
  }
  return typeof content === 'string' ? content : raw
}
// ── JSON parser (extracts JSON from mixed output) ──────────────────

function tryParseJson(raw: string): unknown | null {
  const match = raw.match(/\[[\s\S]*\]|\{[\s\S]*\}/)
  if (!match) return null
  try { return JSON.parse(match[0]) } catch { return null }
}

// ── Text parser (Title: ... URL: ... blocks) ───────────────────────

function parseTextOutput(raw: string): ExaResult[] {
  // Split at each "Title:" block boundary rather than "---" so markdown dividers inside Highlights stay intact
  return raw.split(/(?:^|\r?\n)(?=Title:\s)/).reduce<ExaResult[]>((acc, block) => {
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

export async function searchWebViaExa(query: string, numResults = 5): Promise<ExaResult[]> {
  const raw = await callExaMcpHttp(query, numResults)

  const parsed = tryParseJson(raw)
  if (Array.isArray(parsed)) return parsed.map(toExaResult)
  if (parsed && typeof parsed === 'object' && 'results' in (parsed as Record<string, unknown>)) {
    return ((parsed as Record<string, unknown>).results as Record<string, unknown>[]).map(toExaResult)
  }

  return parseTextOutput(raw)
}

export async function searchExaForLeads(query: string, numResults = 10): Promise<ExaResult[]> {
  return searchWebViaExa(`${query} site:linkedin.com/in`, numResults)
}

// ── LinkedIn People Search ─────────────────────────────────────────

export async function searchLinkedInPeople(
  keywords: string,
  location?: string,
  limit = 10,
): Promise<LinkedInPerson[]> {
  let cmd = `mcporter call linkedin.search_people keywords=${sanitizePsQuery(keywords)}`
  if (location) cmd += ` location=${sanitizePsQuery(location)}`

  let raw: string
  try {
    raw = await runMcporter(cmd)
  } catch {
    const exaFallback = await searchExaForLeads(location ? `${keywords} ${location}` : keywords, limit)
    return exaFallback.map(r => {
      const profile = extractProfileFromSnippet(r.snippet)
      return {
        fullName: r.title.split(/\s*[-–|•]\s*/)[0]?.trim() || r.title,
        headline: profile.headline,
        location: profile.location,
        profileUrl: r.url,
        snippet: r.snippet.substring(0, 300),
      }
    })
  }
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
    `mcporter call linkedin.get_person_profile linkedin_username=${sanitizePsQuery(username)} sections="experience,education,skills"`,
  )
  const parsed = tryParseJson(raw)
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
}

// ── Utilities & Safe Web Fetching ──────────────────────────────────

export function extractLinkedInUsername(url: string): string | null {
  return url.match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? null
}

export function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '::1' ||
      host === '[::1]'
    ) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export async function readProfileViaJina(url: string): Promise<string> {
  if (!isSafePublicUrl(url)) throw new Error('Blocked unsafe URL')
  const res = await fetch(`https://r.jina.ai/${url}`, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) throw new Error(`Jina reader failed: ${res.status}`)
  return (await res.text()).slice(0, 200_000)
}

export async function fetchWebPage(url: string): Promise<{ html: string; text: string; finalUrl: string } | null> {
  if (!isSafePublicUrl(url)) return null

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(6_000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      },
    })
    if (!res.ok) return null
    const contentType = res.headers.get('content-type') || ''
    if (contentType && !/(text|html|xhtml|xml|json)/i.test(contentType)) return null

    const html = (await res.text()).slice(0, 400_000)
    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    // If JS SPA shell with almost no visible text and no email, try Jina Reader to render JS
    if (stripped.length < 250 && !html.includes('@') && !html.includes('tel:')) {
      try {
        const jinaText = await readProfileViaJina(res.url || url)
        return { html, text: jinaText, finalUrl: res.url || url }
      } catch {
        return { html, text: stripped, finalUrl: res.url || url }
      }
    }

    return { html, text: stripped, finalUrl: res.url || url }
  } catch {
    return null
  }
}
