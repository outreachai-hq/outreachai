import { NextRequest, NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { searchExaForLeads, searchLinkedInPeople, extractProfileFromSnippet } from '@/lib/mcporter'
import { getLeadTier, scoreLeadAgainstICP, type ICPConfig, type ScoringResult } from '@/lib/linkedinScoring'
import { normalizeProfileUrl, cleanProspectText } from '@/lib/prospectShards'

export const maxDuration = 60

interface RawLead {
    fullName: string
    headline: string
    location: string
    profileUrl: string
    snippet?: string
    source: 'exa' | 'linkedin'
}

interface SavedLead {
    id: string; name: string; score: number; tier: string
    headline: string | null; company: string | null; location: string | null; about: string | null
}

export async function GET(req: NextRequest) {
    const userId = await getUserId(req)
    if (!userId) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const listName = 'Auto-Prospect Leads'
    const leadList = await prisma.leadList.findFirst({
        where: { userId, name: listName },
        include: {
            leads: {
                orderBy: { createdAt: 'desc' },
                take: 500,
            },
        },
    })

    if (!leadList) {
        return NextResponse.json({
            message: '',
            leads: [],
            stats: { total: 0, saved: 0, duplicates: 0, hot: 0, warm: 0, cold: 0 },
            listId: '',
            listName,
        })
    }

    const leads = leadList.leads.map((lead) => {
        const custom =
            lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
                ? (lead.customFields as Record<string, unknown>)
                : {}
        const meta =
            custom._enrichment && typeof custom._enrichment === 'object' && !Array.isArray(custom._enrichment)
                ? (custom._enrichment as Record<string, unknown>)
                : null

        const parsed = extractProfileFromSnippet(lead.linkedinSnippet ?? '')
        const tier = getLeadTier(lead.score)

        return {
            id: lead.id,
            name: `${lead.firstName} ${lead.lastName ?? ''}`.trim(),
            score: lead.score,
            tier,
            headline: lead.headline ?? lead.linkedinHeadline ?? null,
            company: lead.company ?? null,
            location: parsed.location || null,
            about: lead.linkedinAbout ?? lead.aboutSection ?? null,
            email: lead.email ?? null,
            phone: lead.phone ?? null,
            websiteUrl: typeof meta?.websiteUrl === 'string' ? meta.websiteUrl : null,
            emailType: (meta?.emailType as 'personal' | 'work' | 'generic' | undefined) ?? null,
            isPredicted: typeof meta?.isPredicted === 'boolean' ? meta.isPredicted : false,
            enrichmentSource: typeof meta?.source === 'string' ? meta.source : lead.enrichmentSource,
            allEmailsFound: Array.isArray(meta?.emails) ? (meta.emails as string[]) : lead.email ? [lead.email] : [],
            allPhonesFound: Array.isArray(meta?.phones) ? (meta.phones as string[]) : lead.phone ? [lead.phone] : [],
            enriched: Boolean(meta) || Boolean(lead.enrichmentSource?.startsWith('free-')),
        }
    })

    return NextResponse.json({
        message: `Loaded ${leads.length} saved leads from "${listName}".`,
        leads,
        stats: {
            total: leads.length,
            saved: leads.length,
            duplicates: 0,
            hot: leads.filter(l => l.tier === 'hot').length,
            warm: leads.filter(l => l.tier === 'warm').length,
            cold: leads.filter(l => l.tier === 'cold').length,
        },
        listId: leadList.id,
        listName,
    })
}


// Exa MCP rejects numResults > 100, and one ~100-result call already takes
// ~10s — so a single request is capped and larger targets are reached by the
// client running several requests over different query shards.
const MAX_LIMIT_PER_REQUEST = 100

export async function POST(req: NextRequest) {
    const userId = await getUserId(req)
    if (!userId) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
    const {
        targetRole,
        targetRegion = '',
        targetKeywords = [],
        source = 'exa',
        limit: rawLimit = 10,
        shard = '',
    } = body as {
        targetRole?: string
        targetRegion?: string
        targetKeywords?: string[]
        source?: 'exa' | 'linkedin' | 'both'
        limit?: number
        shard?: string
    }

    if (!targetRole || typeof targetRole !== 'string' || !targetRole.trim()) {
        return NextResponse.json({ error: 'targetRole is required' }, { status: 400 })
    }
    if (!['exa', 'linkedin', 'both'].includes(source)) {
        return NextResponse.json({ error: 'source must be exa, linkedin or both' }, { status: 400 })
    }
    const limit = Math.min(MAX_LIMIT_PER_REQUEST, Math.max(1, Math.floor(Number(rawLimit) || 10)))
    const keywords = Array.isArray(targetKeywords)
        ? targetKeywords.filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
        : []
    const shardHint = typeof shard === 'string' ? shard.trim().slice(0, 80) : ''

    // ── Build ICP config (scoring always uses the user's real ICP) ──
    const icp: ICPConfig = { targetRole, targetRegion, targetKeywords: keywords }

    // ── Build search query (shard hint only widens the search) ──────
    const searchQuery = [targetRole, targetRegion, ...keywords, shardHint]
        .filter(Boolean)
        .join(' ')

    // ── Find or create lead list ───────────────────────────────────
    const listName = 'Auto-Prospect Leads'
    let leadList = await prisma.leadList.findFirst({
        where: { userId, name: listName },
    })
    if (!leadList) {
        leadList = await prisma.leadList.create({
            data: { userId, name: listName },
        })
    }

    // ── Fetch leads from selected source ───────────────────────────
    const rawLeads: RawLead[] = []

    // Production compliance gate (Phase 5.3): disable logged-in LinkedIn scraping via mcporter
    // in production unless explicitly overridden, forcing public Exa search.
    const allowMcporterLinkedIn =
        process.env.NODE_ENV !== 'production' || process.env.ALLOW_MCPORTER_LINKEDIN === 'true'
    const effectiveSource: 'exa' | 'linkedin' | 'both' =
        !allowMcporterLinkedIn && (source === 'linkedin' || source === 'both') ? 'exa' : source

    try {
        // Source: Exa AI (neural search for LinkedIn profiles)
        if (effectiveSource === 'exa' || effectiveSource === 'both') {
            const exaResults = await searchExaForLeads(searchQuery, limit)
            for (const result of exaResults) {
                // Extract name from title (usually "FirstName LastName - Headline")
                const titleParts = result.title.split(/\s*[-–|•]\s*/)
                rawLeads.push({
                    fullName: titleParts[0]?.trim() ?? '',
                    headline: titleParts.slice(1).join(' - ') || '',
                    location: '',
                    profileUrl: result.url,
                    snippet: result.snippet,
                    source: 'exa',
                })
            }
        }

        // Source: LinkedIn MCP (direct LinkedIn search; falls back to Exa)
        if (effectiveSource === 'linkedin' || effectiveSource === 'both') {
            const linkedInResults = await searchLinkedInPeople(
                [targetRole, ...keywords, shardHint].filter(Boolean).join(' '),
                targetRegion || undefined,
                limit
            )
            for (const person of linkedInResults) {
                rawLeads.push({
                    fullName: person.fullName,
                    headline: person.headline,
                    location: person.location,
                    profileUrl: person.profileUrl,
                    snippet: person.snippet,
                    source: 'linkedin',
                })
            }
        }
    } catch (error: unknown) {
        const err = error as Error
        return NextResponse.json(
            { error: `Lead search failed: ${err.message}` },
            { status: 502 }
        )
    }

    const emptyStats = { total: rawLeads.length, saved: 0, duplicates: 0, hot: 0, warm: 0, cold: 0 }
    if (rawLeads.length === 0) {
        return NextResponse.json({
            message: 'No leads found. Try different search terms.',
            leads: [],
            stats: emptyStats,
            listId: leadList.id,
            listName,
        })
    }

    // ── Deduplicate (within this batch AND against the saved list) ──
    // One query for every URL already in the list, compared in canonical
    // form, instead of one findFirst per lead.
    const existing = await prisma.lead.findMany({
        where: { leadListId: leadList.id, linkedinUrl: { not: null } },
        select: { linkedinUrl: true },
    })
    const seenUrls = new Set(existing.map(e => normalizeProfileUrl(e.linkedinUrl!)))

    let duplicates = 0
    const toCreate: Array<{ data: Prisma.LeadCreateManyInput; tier: 'hot' | 'warm' | 'cold'; location: string | null }> = []

    for (const raw of rawLeads) {
        const nameParts = (cleanProspectText(raw.fullName) ?? '').split(/\s+/).filter(Boolean)
        const firstName = cleanProspectText(nameParts[0], 100) || 'Unknown'
        const lastName = cleanProspectText(nameParts.slice(1).join(' '), 150)

        if (!raw.profileUrl && firstName === 'Unknown') continue

        const canonicalUrl = raw.profileUrl ? normalizeProfileUrl(raw.profileUrl) : null
        if (canonicalUrl) {
            if (seenUrls.has(canonicalUrl)) {
                duplicates++
                continue
            }
            seenUrls.add(canonicalUrl)
        }

        // Clean scraped text before extraction/storage (strips unpaired surrogates
        // & NUL bytes that Postgres rejects) and extract location/about BEFORE
        // scoring so region and profile-quality checks don't miss them.
        const snippet = cleanProspectText(raw.snippet)
        const profile = extractProfileFromSnippet(snippet ?? '')
        const finalHeadline = cleanProspectText(profile.headline || raw.headline, 500)
        const finalLocation = cleanProspectText(profile.location || raw.location, 200)
        const about = cleanProspectText(profile.about, 5000)

        const scoring: ScoringResult = scoreLeadAgainstICP(
            {
                headline: finalHeadline,
                about,
                location: finalLocation,
                experience: null,
                skills: null,
                connection: null,
                snippet,
            },
            icp
        )

        toCreate.push({
            tier: scoring.tier,
            location: finalLocation,
            data: {
                leadListId: leadList.id,
                firstName,
                lastName,
                headline: finalHeadline,
                company: cleanProspectText(profile.company, 200),
                linkedinUrl: canonicalUrl,
                status: 'pending',
                score: scoring.totalScore,
                linkedinHeadline: finalHeadline,
                linkedinAbout: about,
                linkedinSnippet: cleanProspectText(snippet, 500),
                enrichedAt: new Date(),
                enrichmentSource: raw.source === 'linkedin' ? 'agent-reach-linkedin' : 'agent-reach-exa',
            },
        })
    }

    // ── Save in one round-trip ─────────────────────────────────────
    let created: Array<{ id: string; firstName: string; lastName: string | null; score: number; headline: string | null; company: string | null; linkedinAbout: string | null }> = []
    if (toCreate.length) {
        try {
            created = await prisma.lead.createManyAndReturn({
                data: toCreate.map(t => t.data),
                select: { id: true, firstName: true, lastName: true, score: true, headline: true, company: true, linkedinAbout: true },
            })
        } catch (error: unknown) {
            console.error('[auto-prospect] saving leads failed', error)
            return NextResponse.json({ error: 'Could not save the found leads. Please try again.' }, { status: 500 })
        }
    }

    // createManyAndReturn preserves input order on PostgreSQL.
    const savedLeads: SavedLead[] = created.map((lead, i) => ({
        id: lead.id,
        name: `${lead.firstName} ${lead.lastName ?? ''}`.trim(),
        score: lead.score,
        tier: toCreate[i].tier,
        headline: lead.headline,
        company: lead.company,
        location: toCreate[i].location,
        about: lead.linkedinAbout,
    }))

    savedLeads.sort((a, b) => b.score - a.score)

    return NextResponse.json({
        message: `Found ${rawLeads.length} leads, saved ${savedLeads.length} new leads.`,
        leads: savedLeads,
        stats: {
            total: rawLeads.length,
            saved: savedLeads.length,
            duplicates,
            hot: savedLeads.filter(l => l.tier === 'hot').length,
            warm: savedLeads.filter(l => l.tier === 'warm').length,
            cold: savedLeads.filter(l => l.tier === 'cold').length,
        },
        listId: leadList.id,
        listName,
    }, { status: 201 })
}
