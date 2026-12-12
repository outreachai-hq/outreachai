
export const DEFAULT_MIN_SCORE = 55

export function getLeadTier(score: number): 'hot' | 'warm' | 'cold' {
    return score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold'
}

export interface ICPConfig {
    targetRole: string       // e.g. "CTO", "VP Engineering", "Head of Sales"
    targetRegion: string     // e.g. "India", "US", "Mumbai"
    targetKeywords: string[] // e.g. ["AI", "SaaS", "startup"]
}
export interface LeadProfile {
    headline?: string | null
    about?: string | null
    location?: string | null
    experience?: unknown[] | null
    skills?: string[] | null
    connection?: string | null
    snippet?: string | null
}
export interface ScoringResult {
    totalScore: number
    breakdown: {
        titleMatch: number
        regionMatch: number
        keywordsMatch: number
        companySize: number
        profileQuality: number
        connection: number
        recency: number
    }
    tier: 'hot' | 'warm' | 'cold'
}
// ── Score a single lead ────────────────────────────────────────────
export function scoreLeadAgainstICP(
    lead: LeadProfile,
    icp: ICPConfig
): ScoringResult {
    const breakdown = {
        titleMatch: scoreTitleMatch(lead.headline, icp.targetRole),
        regionMatch: scoreRegionMatch(lead.location, icp.targetRegion),
        keywordsMatch: scoreKeywordsMatch(lead, icp.targetKeywords),
        companySize: scoreCompanySize(lead.experience),
        profileQuality: scoreProfileQuality(lead),
        connection: scoreConnection(lead.connection),
        recency: scoreRecency(lead.snippet),
    }
    const totalScore = Object.values(breakdown).reduce((sum, v) => sum + v, 0)
    const tier = getLeadTier(totalScore)
    return { totalScore, breakdown, tier }
}
// ── Individual scoring functions ───────────────────────────────────
function scoreTitleMatch(headline: string | null | undefined, targetRole: string): number {
    if (!headline) return 0
    const h = headline.toLowerCase()
    const target = targetRole.toLowerCase()
    // Exact role match
    if (h.includes(target)) return 25
    // Partial matches — check individual words
    const targetWords = target.split(/\s+/).filter(w => w.length > 2)
    const matchedWords = targetWords.filter(w => h.includes(w))
    const ratio = targetWords.length > 0 ? matchedWords.length / targetWords.length : 0
    // Seniority bonus
    const seniorTitles = ['cto', 'ceo', 'coo', 'vp', 'vice president', 'director', 'head of', 'founder', 'co-founder', 'chief']
    const hasSeniority = seniorTitles.some(t => h.includes(t))
    return Math.round(ratio * 20 + (hasSeniority ? 5 : 0))
}
function scoreRegionMatch(location: string | null | undefined, targetRegion: string): number {
    if (!location || !targetRegion) return 5 // Neutral if unknown
    const loc = location.toLowerCase()
    const regions = targetRegion.toLowerCase().split(',').map(r => r.trim())
    for (const region of regions) {
        if (loc.includes(region)) return 15
        // Check common abbreviations
        const abbrevs: Record<string, string[]> = {
            'us': ['united states', 'usa', 'san francisco', 'new york', 'seattle', 'austin', 'boston'],
            'india': ['mumbai', 'bangalore', 'bengaluru', 'delhi', 'hyderabad', 'pune', 'chennai', 'gurgaon', 'noida'],
            'uk': ['united kingdom', 'london', 'manchester', 'birmingham'],
        }
        const expanded = abbrevs[region] ?? []
        if (expanded.some(a => loc.includes(a))) return 15
    }
    return 0
}
function scoreKeywordsMatch(lead: LeadProfile, keywords: string[]): number {
    if (!keywords.length) return 10 // No keywords = neutral
    const text = [
        lead.headline ?? '',
        lead.about ?? '',
        lead.snippet ?? '',
        ...(lead.skills ?? []),
    ].join(' ').toLowerCase()
    const matched = keywords.filter(kw => text.includes(kw.toLowerCase()))
    const ratio = matched.length / keywords.length
    return Math.round(ratio * 20)
}
function scoreCompanySize(experience: unknown[] | null | undefined): number {
    if (!experience || !Array.isArray(experience)) return 5 // Unknown = neutral
    // More experience entries = more established professional
    if (experience.length >= 3) return 10
    if (experience.length >= 1) return 7
    return 3
}
function scoreProfileQuality(lead: LeadProfile): number {
    let score = 0
    if (lead.headline) score += 3
    if (lead.about) score += 3
    if (lead.experience && Array.isArray(lead.experience) && lead.experience.length > 0) score += 2
    if (lead.skills && Array.isArray(lead.skills) && lead.skills.length > 0) score += 2
    return score
}
function scoreConnection(connection: string | null | undefined): number {
    if (!connection) return 3
    if (connection.includes('1st')) return 10
    if (connection.includes('2nd')) return 7
    if (connection.includes('3rd')) return 3
    return 3
}
function scoreRecency(snippet: string | null | undefined): number {
    // If snippet mentions recent activity, score higher
    if (!snippet) return 5
    const recentKeywords = ['2026', '2025', 'recently', 'just', 'today', 'this week', 'this month']
    const hasRecent = recentKeywords.some(k => snippet.toLowerCase().includes(k))
    return hasRecent ? 10 : 5
}