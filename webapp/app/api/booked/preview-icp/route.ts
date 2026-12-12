import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { extractProfileFromSnippet, searchExaForLeads } from '@/lib/mcporter'
import { DEFAULT_MIN_SCORE, scoreLeadAgainstICP } from '@/lib/linkedinScoring'
import { cleanProspectText } from '@/lib/prospectShards'

export const maxDuration = 30

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const targetRole = typeof body?.targetRole === 'string' ? body.targetRole.trim() : ''
  const targetRegion = typeof body?.targetRegion === 'string' ? body.targetRegion.trim() : ''
  const minScore = Number(body?.minScore ?? DEFAULT_MIN_SCORE)
  const targetKeywords = Array.isArray(body?.targetKeywords)
    ? body.targetKeywords.filter((k: unknown): k is string => typeof k === 'string').map((k: string) => k.trim()).filter(Boolean)
    : typeof body?.targetKeywords === 'string'
    ? body.targetKeywords.split(',').map((k: string) => k.trim()).filter(Boolean)
    : []

  if (!targetRole) {
    return NextResponse.json({ error: 'targetRole is required' }, { status: 400 })
  }

  const query = [targetRole, targetRegion, ...targetKeywords].filter(Boolean).join(' ')
  try {
    const results = await searchExaForLeads(query, 8)
    const icp = { targetRole, targetRegion, targetKeywords }

    const samples = results.map((r) => {
      const titleParts = r.title.split(/\s*[-–|•]\s*/)
      const name = cleanProspectText(titleParts[0], 100) || 'Prospect'
      const rawHeadline = titleParts.slice(1).join(' - ') || ''
      const snippet = cleanProspectText(r.snippet)
      const parsed = extractProfileFromSnippet(snippet ?? '')
      const headline = cleanProspectText(parsed.headline || rawHeadline, 300)
      const location = cleanProspectText(parsed.location, 150)
      const about = cleanProspectText(parsed.about, 600)

      const scored = scoreLeadAgainstICP(
        { headline, about, location, snippet },
        icp,
      )

      return {
        name,
        headline,
        company: parsed.company,
        location,
        url: r.url,
        score: scored.totalScore,
        tier: scored.tier,
        passesMinScore: scored.totalScore >= minScore,
        breakdown: scored.breakdown,
      }
    })

    samples.sort((a, b) => b.score - a.score)

    return NextResponse.json({
      samples,
      qualifyingCount: samples.filter((s) => s.score >= minScore).length,
      totalSampled: samples.length,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Preview search failed'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
