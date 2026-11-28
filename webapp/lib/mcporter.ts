import { exec } from 'child_process'
import { promisify } from 'util'

const execAsync = promisify(exec)

export interface ExaResult {
    title: string
    url: string
    snippet: string
    about?: string
    publishedDate?: string
    author?: string
}

export interface LinkedInPerson {
    fullName: string
    headline: string
    location: string
    profileUrl: string
    about?: string
    snippet?: string
}
async function runMcporter(command: string): Promise<string> {
    try {
        const { stdout, stderr } = await execAsync(command, {
            timeout: 30000,          // 30 seconds max
            maxBuffer: 1024 * 1024,  // 1MB data limit
            shell: 'powershell.exe', // Windows PowerShell use karega
        })
        if (stderr && !stdout) {
            console.error('[mcporter stderr]', stderr)
        }
        return stdout.trim()
    } catch (error: unknown) {
        const err = error as Error & { stderr?: string }
        console.error('[mcporter error]', err.message)
        throw new Error(`mcporter command failed: ${err.stderr || err.message}`)
    }
}

function tryParseJson(raw: string): unknown | null {
    const jsonMatch = raw.match(/\[[\s\S]*\]|\{[\s\S]*\}/)
    if (!jsonMatch) return null
    try {
        return JSON.parse(jsonMatch[0])
    } catch {
        return null
    }
}

// ── Parse mcporter text output ─────────────────────────────────────
// mcporter outputs structured text blocks separated by "---"
// Each block has: Title: ..., URL: ..., Published: ..., Highlights: ...

function parseTextOutput(raw: string): ExaResult[] {
    const blocks = raw.split(/\n---\n/)
    const results: ExaResult[] = []

    for (const block of blocks) {
        const titleMatch = block.match(/^Title:\s*(.+)$/m)
        const urlMatch = block.match(/^URL:\s*(.+)$/m)
        const publishedMatch = block.match(/^Published:\s*(.+)$/m)
        const authorMatch = block.match(/^Author:\s*(.+)$/m)

        // Extract highlights/snippet text (everything after "Highlights:")
        const highlightsIdx = block.indexOf('Highlights:')
        let snippet = ''
        if (highlightsIdx !== -1) {
            snippet = block.substring(highlightsIdx + 'Highlights:'.length).trim()
            // Take first 500 chars as snippet
            snippet = snippet.substring(0, 500)
        }

        if (titleMatch && urlMatch) {
            results.push({
                title: titleMatch[1].trim(),
                url: urlMatch[1].trim(),
                snippet,
                publishedDate: publishedMatch ? publishedMatch[1].trim() : undefined,
                author: authorMatch && authorMatch[1].trim() !== 'N/A' ? authorMatch[1].trim() : undefined,
            })
        }
    }

    return results
}
export async function searchExaForLeads(query: string, numResults = 10): Promise<ExaResult[]> {
    const safeQuery = query.replace(/"/g, '\\"')
    const cmd = `mcporter call exa.web_search_exa query="${safeQuery} site:linkedin.com/in" numResults=${numResults}`

    const raw = await runMcporter(cmd)
    const parsed = tryParseJson(raw)
    if (Array.isArray(parsed)) {
        return parsed.map((item: Record<string, unknown>) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.snippet ?? item.text ?? ''),
            publishedDate: item.publishedDate ? String(item.publishedDate) : undefined,
            author: item.author ? String(item.author) : undefined,
        }))
    }

    // Fallback: parse as object with results array
    if (parsed && typeof parsed === 'object' && 'results' in (parsed as Record<string, unknown>)) {
        const results = (parsed as Record<string, unknown>).results as Record<string, unknown>[]
        return results.map((item) => ({
            title: String(item.title ?? ''),
            url: String(item.url ?? ''),
            snippet: String(item.snippet ?? item.text ?? ''),
            publishedDate: item.publishedDate ? String(item.publishedDate) : undefined,
            author: item.author ? String(item.author) : undefined,
        }))
    }

    // Fallback 2: parse as structured text (Title: ..., URL: ..., ---)
    const textResults = parseTextOutput(raw)
    if (textResults.length > 0) {
        return textResults
    }

    return []
}

// ── LinkedIn People Search ─────────────────────────────────────────
export async function searchLinkedInPeople(
    keywords: string,
    location?: string,
    limit = 10
): Promise<LinkedInPerson[]> {
    const safeKeywords = keywords.replace(/"/g, '\\"')
    let cmd = `mcporter call linkedin.search_people keywords="${safeKeywords}"`
    if (location) {
        cmd += ` location="${location.replace(/"/g, '\\"')}"`
    }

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

    // Fallback: parse text output and convert to LinkedInPerson format
    const textResults = parseTextOutput(raw)
    if (textResults.length > 0) {
        return textResults.slice(0, limit).map(r => {
            // Extract name and headline from title (e.g. "N. R. Narayana Murthy")
            // and from snippet (e.g. "Founder, Infosys\nBengaluru, Karnataka, India")
            const lines = r.snippet.split('\n').filter(l => l.trim() && !l.startsWith('#'))
            const headline = lines[0] ?? ''
            const location = lines[1]?.replace(/\(.*?\)/g, '').trim() ?? ''
            return {
                fullName: r.title,
                headline,
                location,
                profileUrl: r.url,
                snippet: r.snippet.substring(0, 300),
            }
        })
    }

    return []
}

// ── LinkedIn Profile Fetch ─────────────────────────────────────────
export async function getLinkedInProfile(
    username: string
): Promise<Record<string, unknown> | null> {
    const cmd = `mcporter call linkedin.get_person_profile linkedin_username="${username}" sections="experience,education,skills"`

    const raw = await runMcporter(cmd)
    const parsed = tryParseJson(raw)

    if (parsed && typeof parsed === 'object') {
        return parsed as Record<string, unknown>
    }
    return null
}


export function extractLinkedInUsername(url: string): string | null {
    const match = url.match(/linkedin\.com\/in\/([^/?#]+)/)
    return match ? match[1] : null
}


export async function readProfileViaJina(linkedinUrl: string): Promise<string> {
    const res = await fetch(`https://r.jina.ai/${linkedinUrl}`, {
        headers: { Accept: 'text/plain' },
    })
    if (!res.ok) throw new Error(`Jina reader failed: ${res.status}`)
    return res.text()
}