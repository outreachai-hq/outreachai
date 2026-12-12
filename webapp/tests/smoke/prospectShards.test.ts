import { describe, it, expect } from 'vitest'
import { buildQueryShards, normalizeProfileUrl, cleanProspectText } from '@/lib/prospectShards'

describe('buildQueryShards', () => {
  it('always starts with the plain base query', () => {
    expect(buildQueryShards('Founder', '')[0]).toBe('')
  })

  it('expands a known country into cities, before role synonyms', () => {
    const shards = buildQueryShards('CTO', 'India')
    expect(shards).toContain('Bengaluru')
    expect(shards).toContain('Mumbai')
    expect(shards.indexOf('Bengaluru')).toBeLessThan(shards.indexOf('VP Engineering'))
  })

  it('understands region aliases', () => {
    expect(buildQueryShards('CEO', 'USA')).toContain('San Francisco')
    expect(buildQueryShards('CEO', 'uk')).toContain('London')
  })

  it('skips the synonym identical to the typed role and never repeats a shard', () => {
    const shards = buildQueryShards('CTO', 'India')
    expect(shards.filter(s => s.toLowerCase() === 'cto')).toHaveLength(0)
    const lowered = shards.map(s => s.toLowerCase())
    expect(new Set(lowered).size).toBe(lowered.length)
  })

  it('still yields extra shards for an unknown region and role', () => {
    const shards = buildQueryShards('Beekeeper', 'Atlantis')
    expect(shards.length).toBeGreaterThan(1)
    expect(shards).toContain('startup')
  })

  it('respects the max cap', () => {
    expect(buildQueryShards('CTO', 'India', 5)).toHaveLength(5)
  })
})

describe('normalizeProfileUrl', () => {
  it('folds country subdomains, query strings, case and trailing slashes', () => {
    const canonical = 'https://www.linkedin.com/in/jane-doe'
    expect(normalizeProfileUrl('https://in.linkedin.com/in/Jane-Doe/')).toBe(canonical)
    expect(normalizeProfileUrl('https://www.linkedin.com/in/jane-doe?originalSubdomain=in')).toBe(canonical)
    expect(normalizeProfileUrl('https://linkedin.com/in/jane-doe#about')).toBe(canonical)
  })

  it('does not throw on non-URL input', () => {
    expect(normalizeProfileUrl('not a url/')).toBe('not a url')
  })
})

describe('cleanProspectText', () => {
  it('never splits an emoji when truncating', () => {
    const out = cleanProspectText('ab😀cd', 3)!
    expect(out).toBe('ab😀')
    expect(() => JSON.parse(JSON.stringify(out))).not.toThrow()
  })

  it('removes unpaired surrogates and NUL bytes', () => {
    expect(cleanProspectText('x\uD83Dy\uDE00z\u0000')).toBe('xyz')
  })

  it('returns null for empty input', () => {
    expect(cleanProspectText('')).toBeNull()
    expect(cleanProspectText('   ')).toBeNull()
    expect(cleanProspectText(undefined)).toBeNull()
  })
})
