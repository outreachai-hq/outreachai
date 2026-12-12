import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { checkRateLimit } from '@/lib/rateLimit'
import { DEFAULT_MIN_SCORE, scoreLeadAgainstICP } from '@/lib/linkedinScoring'
import { extractProfileFromSnippet, searchExaForLeads } from '@/lib/mcporter'
import { buildQueryShards, cleanProspectText } from '@/lib/prospectShards'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rl = checkRateLimit(`preview-icp:${userId}`, 15, 5 * 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many ICP preview requests. Please wait a minute.' },
      { status: 429 },
    )
  }

  const body = await req.json().catch(() => ({}))
  const targetRole = typeof body.targetRole === 'string' ? body.targetRole.trim() : ''
  const targetRegion = typeof body.targetRegion === 'string' ? body.targetRegion.trim() : ''
  const targetKeywords = Array.isArray(body.targetKeywords)
    ? body.targetKeywords.map((k: unknown) => String(k).trim()).filter(Boolean)
    : typeof body.targetKeywords === 'string'
      ? body.targetKeywords.split(',').map((k: string) => k.trim()).filter(Boolean)
      : []
  const minScore = Math.min(100, Math.max(0, Number(body.minScore) || DEFAULT_MIN_SCORE))

  if (!targetRole || !targetRegion) {
    return NextResponse.json({ error: 'targetRole and targetRegion are required' }, { status: 400 })
  }

  if (!process.env.EXA_API_KEY) {
    return NextResponse.json({
      source: 'unavailable',
      minScore,
      totalCount: 0,
      matchedCount: 0,
      leads: [],
      message: 'EXA_API_KEY is not configured in this environment — scoring rules are active once configured.',
    })
  }

  const shards = buildQueryShards(targetRole, targetRegion, 1)
  const searchQuery = [targetRole, targetRegion, ...targetKeywords, shards[0] || '']
    .filter(Boolean)
    .join(' ')
  const raw = await searchExaForLeads(searchQuery, 8).catch(() => [])

  const scored = raw.map((r) => {
    const titleParts = (r.title || '').split(/\s*[-–|•]\s*/)
    const fullName = cleanProspectText(titleParts[0]) || 'Unknown'
    const rawHeadline = titleParts.slice(1).join(' - ') || ''
    const snippet = cleanProspectText(r.snippet)
    const profile = extractProfileFromSnippet(snippet ?? '')
    const finalHeadline = cleanProspectText(profile.headline || rawHeadline, 240)
    const finalLocation = cleanProspectText(profile.location, 200)
    const about = cleanProspectText(profile.about, 2000)

    const scoring = scoreLeadAgainstICP(
      {
        headline: finalHeadline,
        location: finalLocation,
        about,
        snippet,
      },
      { targetRole, targetRegion, targetKeywords },
    )
    return {
      fullName,
      headline: finalHeadline || '',
      company: cleanProspectText(profile.company, 120) || '',
      location: finalLocation || '',
      score: scoring.totalScore,
      tier: scoring.tier,
      qualified: scoring.totalScore >= minScore,
    }
  })

  return NextResponse.json({
    source: 'exa',
    minScore,
    totalCount: scored.length,
    matchedCount: scored.filter((l) => l.qualified).length,
    leads: scored,
  })
}
