import { describe, it, expect } from 'vitest'
import { DEFAULT_MIN_SCORE, getLeadTier, scoreLeadAgainstICP } from '@/lib/linkedinScoring'
import { extractProfileFromSnippet } from '@/lib/mcporter'

describe('linkedinScoring + snippet extraction order', () => {
  const snippet = [
    '# Priya Sharma',
    'CTO at CloudPulse | Building B2B SaaS in India',
    'Bengaluru, Karnataka, India (IN)',
    '500+ connections',
    '## About',
    'Scaling engineering teams and SaaS infrastructure since 2026.',
  ].join('\n')

  it('scores higher than DEFAULT_MIN_SCORE when extracted location and about are passed in', () => {
    const icp = { targetRole: 'CTO', targetRegion: 'India', targetKeywords: ['SaaS'] }
    const profile = extractProfileFromSnippet(snippet)

    // Reproduces the old bug: scoring without extracted location/about caps the score artificially low.
    const withoutExtracted = scoreLeadAgainstICP(
      { headline: 'Building B2B SaaS in India', about: null, location: '', snippet },
      icp,
    )
    const withExtracted = scoreLeadAgainstICP(
      {
        headline: profile.headline,
        about: profile.about,
        location: profile.location,
        snippet,
      },
      icp,
    )

    expect(profile.location).toBe('Bengaluru, Karnataka, India')
    expect(profile.about).toContain('SaaS infrastructure')
    expect(withExtracted.breakdown.regionMatch).toBe(15)
    expect(withoutExtracted.breakdown.regionMatch).toBe(5)
    expect(withExtracted.totalScore).toBeGreaterThanOrEqual(DEFAULT_MIN_SCORE)
    expect(withExtracted.totalScore).toBeGreaterThan(withoutExtracted.totalScore)
    expect(getLeadTier(withExtracted.totalScore)).toBe('hot')
  })

  it('classifies score tiers consistently', () => {
    expect(getLeadTier(70)).toBe('hot')
    expect(getLeadTier(55)).toBe('warm')
    expect(getLeadTier(39)).toBe('cold')
  })
})
