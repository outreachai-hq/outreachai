/**
 * Phase 0 Lead Scoring Calibration Script
 *
 * Fetches ~200 real LinkedIn profiles via Exa AI across representative ICP queries,
 * compares BEFORE (broken order: no extracted location/about) vs AFTER (fixed order),
 * and prints a score histogram + percentiles to choose a realistic default minScore.
 *
 * Usage (from webapp/):
 *   npx tsx scripts/calibrate-lead-scores.ts
 */

import { searchExaForLeads, extractProfileFromSnippet } from '../lib/mcporter'
import { scoreLeadAgainstICP, type ICPConfig } from '../lib/linkedinScoring'

interface CalibrationCase {
  label: string
  icp: ICPConfig
  query: string
  count: number
}

const CASES: CalibrationCase[] = [
  {
    label: 'CTO · India · SaaS',
    icp: { targetRole: 'CTO', targetRegion: 'India', targetKeywords: ['SaaS'] },
    query: 'CTO India SaaS',
    count: 60,
  },
  {
    label: 'Founder · India · SaaS, AI',
    icp: { targetRole: 'Founder', targetRegion: 'India', targetKeywords: ['SaaS', 'AI'] },
    query: 'Founder India SaaS AI',
    count: 60,
  },
  {
    label: 'VP Sales · US · B2B, SaaS',
    icp: { targetRole: 'VP Sales', targetRegion: 'US', targetKeywords: ['B2B', 'SaaS'] },
    query: 'VP Sales United States B2B SaaS',
    count: 40,
  },
  {
    label: 'CEO · Bengaluru · Fintech',
    icp: { targetRole: 'CEO', targetRegion: 'India', targetKeywords: ['Fintech'] },
    query: 'CEO Bengaluru Fintech',
    count: 40,
  },
]

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return sorted[idx]
}

function summarize(name: string, scores: number[]) {
  const sorted = [...scores].sort((a, b) => a - b)
  const buckets = Array.from({ length: 10 }, () => 0)
  for (const s of sorted) {
    const idx = Math.min(9, Math.floor(s / 10))
    buckets[idx]++
  }

  console.log(`\n=== ${name} (n=${sorted.length}) ===`)
  console.log(
    `min=${sorted[0] ?? 0}  p25=${percentile(sorted, 25)}  p50=${percentile(sorted, 50)}  p75=${percentile(sorted, 75)}  p90=${percentile(sorted, 90)}  max=${sorted[sorted.length - 1] ?? 0}`,
  )
  console.log('Histogram:')
  for (let i = 0; i < 10; i++) {
    const lo = i * 10
    const hi = i === 9 ? 100 : lo + 9
    const count = buckets[i]
    const bar = '#'.repeat(Math.round((count / Math.max(1, sorted.length)) * 40))
    console.log(`  ${String(lo).padStart(2)}-${String(hi).padStart(3)}: ${String(count).padStart(3)}  ${bar}`)
  }
  for (const cutoff of [40, 45, 50, 55, 60, 65, 70]) {
    const pass = sorted.filter(s => s >= cutoff).length
    console.log(`  >= ${cutoff}: ${pass}/${sorted.length} (${Math.round((pass / Math.max(1, sorted.length)) * 100)}%)`)
  }
}

async function main() {
  const seen = new Set<string>()
  const beforeScores: number[] = []
  const afterScores: number[] = []
  const ctoIndiaScores: number[] = []
  let locationExtracted = 0
  let aboutExtracted = 0
  const sampleDetails: Array<{ name: string; loc: string | null; hasAbout: boolean; before: number; after: number; breakdown: string }> = []

  for (const c of CASES) {
    console.log(`Fetching ${c.count} leads for: ${c.label}...`)
    const results = await searchExaForLeads(c.query, c.count)
    console.log(`  got ${results.length} results`)

    for (const r of results) {
      if (r.url && seen.has(r.url)) continue
      if (r.url) seen.add(r.url)

      const titleParts = r.title.split(/\s*[-–|•]\s*/)
      const rawHeadline = titleParts.slice(1).join(' - ') || ''
      const profile = extractProfileFromSnippet(r.snippet ?? '')
      const finalHeadline = profile.headline || rawHeadline || null
      const finalLocation = profile.location || null
      const about = profile.about || null

      if (finalLocation) locationExtracted++
      if (about) aboutExtracted++

      const before = scoreLeadAgainstICP(
        { headline: rawHeadline, about: null, location: '', snippet: r.snippet },
        c.icp,
      )
      const after = scoreLeadAgainstICP(
        { headline: finalHeadline, about, location: finalLocation, snippet: r.snippet },
        c.icp,
      )

      beforeScores.push(before.totalScore)
      afterScores.push(after.totalScore)
      if (c.label.startsWith('CTO')) ctoIndiaScores.push(after.totalScore)

      if (sampleDetails.length < 10) {
        sampleDetails.push({
          name: titleParts[0]?.trim() || 'Unknown',
          loc: finalLocation,
          hasAbout: Boolean(about),
          before: before.totalScore,
          after: after.totalScore,
          breakdown: `T=${after.breakdown.titleMatch} R=${after.breakdown.regionMatch} K=${after.breakdown.keywordsMatch} C=${after.breakdown.companySize} Q=${after.breakdown.profileQuality} D=${after.breakdown.connection} Rec=${after.breakdown.recency}`,
        })
      }
    }
  }

  console.log(`\nExtracted location on ${locationExtracted}/${afterScores.length} leads; about on ${aboutExtracted}/${afterScores.length} leads.`)
  summarize('BEFORE FIX (no extracted location/about)', beforeScores)
  summarize('AFTER FIX (with extracted profile fields)', afterScores)
  summarize('AFTER FIX: CTO · India · SaaS only', ctoIndiaScores)

  console.log('\nSample leads (first 10):')
  for (const s of sampleDetails) {
    console.log(`  - ${s.name} | loc="${s.loc ?? '-'}" | about=${s.hasAbout} | ${s.before} -> ${s.after} (${s.breakdown})`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
