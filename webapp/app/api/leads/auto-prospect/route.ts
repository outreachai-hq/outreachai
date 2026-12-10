import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { searchExaForLeads, searchLinkedInPeople, extractProfileFromSnippet } from '@/lib/mcporter'
import { scoreLeadAgainstICP, type ICPConfig, type ScoringResult } from '@/lib/linkedinScoring'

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

function getTier(score: number): 'hot' | 'warm' | 'cold' {
    return score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold'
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
                take: 50,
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
        const tier = getTier(lead.score)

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


export async function POST(req: NextRequest) {
    const userId = await getUserId(req)
    if (!userId) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const {
        targetRole,
        targetRegion = '',
        targetKeywords = [],
        source = 'exa',
        limit = 10,
    } = body as {
        targetRole: string
        targetRegion?: string
        targetKeywords?: string[]
        source?: 'exa' | 'linkedin' | 'both'
        limit?: number
    }

    if (!targetRole) {
        return NextResponse.json({ error: 'targetRole is required' }, { status: 400 })
    }

    // ── Build ICP config ───────────────────────────────────────────
    const icp: ICPConfig = { targetRole, targetRegion, targetKeywords }

    // ── Build search query ─────────────────────────────────────────
    const searchQuery = [
        targetRole,
        targetRegion,
        ...targetKeywords,
    ].filter(Boolean).join(' ')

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

    try {
        // Source: Exa AI (neural search for LinkedIn profiles)
        if (source === 'exa' || source === 'both') {
            const exaResults = await searchExaForLeads(searchQuery, limit)
            for (const result of exaResults) {
                // Extract name from title (usually "FirstName LastName - Headline")
                const nameParts = result.title.split(/\s*[-–|•]\s*/)[0]?.trim() ?? ''
                rawLeads.push({
                    fullName: nameParts,
                    headline: result.title.split(/\s*[-–|•]\s*/).slice(1).join(' - ') || '',
                    location: '',
                    profileUrl: result.url,
                    snippet: result.snippet,
                    source: 'exa',
                })
            }
        }

        // Source: LinkedIn MCP (direct LinkedIn search)
        if (source === 'linkedin' || source === 'both') {
            const linkedInResults = await searchLinkedInPeople(
                searchQuery,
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
            { status: 500 }
        )
    }

    if (rawLeads.length === 0) {
        return NextResponse.json({
            message: 'No leads found. Try different search terms.',
            leads: [],
            stats: { total: 0, saved: 0, duplicates: 0 },
        })
    }

    // ── Score & Save leads ─────────────────────────────────────────
    const savedLeads: SavedLead[] = []
    let duplicates = 0

    for (const raw of rawLeads) {
        // Split full name
        const nameParts = raw.fullName.trim().split(/\s+/)
        const firstName = nameParts[0] || 'Unknown'
        const lastName = nameParts.slice(1).join(' ') || null

        // Skip if no useful data
        if (firstName === 'Unknown' && !raw.profileUrl) continue

        // Check for duplicate (by LinkedIn URL)
        if (raw.profileUrl) {
            const existing = await prisma.lead.findFirst({
                where: { leadListId: leadList.id, linkedinUrl: raw.profileUrl },
            })
            if (existing) {
                duplicates++
                continue
            }
        }

        // Score the lead against ICP
        const scoring: ScoringResult = scoreLeadAgainstICP(
            {
                headline: raw.headline,
                about: null,
                location: raw.location,
                experience: null,
                skills: null,
                connection: null,
                snippet: raw.snippet,
            },
            icp
        )

        // Extract structured profile data from snippet
        const profile = extractProfileFromSnippet(raw.snippet ?? '')

        // Use extracted data, with raw data as fallback
        const finalHeadline = profile.headline || raw.headline || null
        const company = profile.company || null
        const finalLocation = profile.location || raw.location || null
        const about = profile.about || null

        // Save to database
        const lead = await prisma.lead.create({
            data: {
                leadListId: leadList.id,
                firstName,
                lastName,
                headline: finalHeadline,
                company,
                linkedinUrl: raw.profileUrl || null,
                status: 'pending',
                score: scoring.totalScore,
                // LinkedIn enrichment fields
                linkedinHeadline: finalHeadline,
                linkedinAbout: about,
                linkedinSnippet: (raw.snippet ?? '').substring(0, 500) || null,
                enrichedAt: new Date(),
                enrichmentSource: raw.source === 'linkedin' ? 'agent-reach-linkedin' : 'agent-reach-exa',
            },
        })

        savedLeads.push({
            id: lead.id,
            name: `${firstName} ${lastName ?? ''}`.trim(),
            score: scoring.totalScore,
            tier: scoring.tier,
            headline: finalHeadline,
            company,
            location: finalLocation,
            about,
        })
    }

    // ── Sort by score (highest first) ──────────────────────────────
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