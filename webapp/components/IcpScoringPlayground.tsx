'use client'

import { useMemo, useState } from 'react'
import { CheckCircle2, Flame, Sliders, Sparkles, XCircle } from 'lucide-react'
import { DEFAULT_MIN_SCORE, scoreLeadAgainstICP } from '@/lib/linkedinScoring'
import { buildQueryShards } from '@/lib/prospectShards'

interface CandidatePreset {
  label: string
  headline: string
  location: string
  about: string
  connection: string
  experienceCount: number
  skills: string[]
  snippet: string
}

const PRESETS: CandidatePreset[] = [
  {
    label: 'Hot Match (CTO · Bengaluru)',
    headline: 'CTO & Co-founder at FinStack AI — B2B SaaS Treasury Infrastructure',
    location: 'Bengaluru, Karnataka, India',
    about:
      'Building autonomous AI treasury & multi-currency SaaS workflows for high-growth FinTech teams.',
    connection: '2nd',
    experienceCount: 4,
    skills: ['AI', 'SaaS', 'FinTech', 'Distributed Systems'],
    snippet: 'Published architecture update in 2026 on real-time settlement.',
  },
  {
    label: 'Warm Match (VP Eng · Mumbai)',
    headline: 'VP Engineering at CloudScale Enterprise',
    location: 'Mumbai, India',
    about: 'Scaling cloud platform teams and developer productivity across APAC.',
    connection: '3rd',
    experienceCount: 3,
    skills: ['Cloud', 'Platform Engineering', 'SaaS'],
    snippet: 'Active on LinkedIn in 2025.',
  },
  {
    label: 'Cold Mismatch (Agency · London)',
    headline: 'Social Media Brand Consultant at CreativeStudio',
    location: 'London, United Kingdom',
    about: 'Helping D2C lifestyle brands design Instagram campaigns.',
    connection: '3rd',
    experienceCount: 1,
    skills: ['Branding', 'Design'],
    snippet: 'Portfolio profile.',
  },
]

export default function IcpScoringPlayground() {
  const [targetRole, setTargetRole] = useState('CTO')
  const [targetRegion, setTargetRegion] = useState('India')
  const [keywordsRaw, setKeywordsRaw] = useState('AI, SaaS, FinTech')
  const [minScore, setMinScore] = useState(DEFAULT_MIN_SCORE)

  const [headline, setHeadline] = useState(PRESETS[0].headline)
  const [location, setLocation] = useState(PRESETS[0].location)
  const [about, setAbout] = useState(PRESETS[0].about)
  const [connection, setConnection] = useState(PRESETS[0].connection)
  const [experienceCount, setExperienceCount] = useState(PRESETS[0].experienceCount)
  const [snippet, setSnippet] = useState(PRESETS[0].snippet)

  const targetKeywords = useMemo(
    () =>
      keywordsRaw
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
    [keywordsRaw],
  )

  const result = useMemo(
    () =>
      scoreLeadAgainstICP(
        {
          headline,
          location,
          about,
          connection,
          experience: Array.from({ length: experienceCount }, (_, i) => ({ id: i })),
          skills: about.split(/\W+/).filter((w) => w.length > 2),
          snippet,
        },
        {
          targetRole: targetRole || 'CTO',
          targetRegion: targetRegion || 'India',
          targetKeywords,
        },
      ),
    [headline, location, about, connection, experienceCount, snippet, targetRole, targetRegion, targetKeywords],
  )

  const shards = useMemo(
    () => buildQueryShards(targetRole || 'CTO', targetRegion || 'India', 10),
    [targetRole, targetRegion],
  )

  const qualified = result.totalScore >= minScore

  const dimensionRows = [
    { label: 'Title & Seniority Match', value: result.breakdown.titleMatch, max: 25 },
    { label: 'Keywords Coverage', value: result.breakdown.keywordsMatch, max: 20 },
    { label: 'Region & Metro Expansion', value: result.breakdown.regionMatch, max: 15 },
    { label: 'Career Depth (Experience)', value: result.breakdown.companySize, max: 10 },
    { label: 'Profile Completeness', value: result.breakdown.profileQuality, max: 10 },
    { label: 'Network Proximity', value: result.breakdown.connection, max: 10 },
    { label: 'Activity Recency', value: result.breakdown.recency, max: 10 },
  ]

  function applyPreset(p: CandidatePreset) {
    setHeadline(p.headline)
    setLocation(p.location)
    setAbout(p.about)
    setConnection(p.connection)
    setExperienceCount(p.experienceCount)
    setSnippet(p.snippet)
  }

  return (
    <div className="rounded-2xl border border-gray-800 bg-gray-950 text-white p-5 sm:p-6 shadow-2xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400 mb-1">
            <Sliders className="w-3.5 h-3.5" />
            LIVE IN-BROWSER ENGINE · lib/linkedinScoring.ts + lib/prospectShards.ts
          </div>
          <h3 className="text-lg sm:text-xl font-extrabold">
            Interactive ICP Scoring &amp; Query Sharding Playground
          </h3>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p)}
              className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 border border-white/10 text-gray-200 cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Left: ICP Definition + Candidate Inputs */}
        <div className="space-y-4">
          <div className="rounded-xl bg-white/5 border border-white/10 p-4 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-blue-300">
              1. Your ICP Configuration
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-gray-400 mb-1">Target Role</label>
                <input
                  type="text"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  aria-label="Target Role"
                  className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-gray-400 mb-1">Target Region</label>
                <input
                  type="text"
                  value={targetRegion}
                  onChange={(e) => setTargetRegion(e.target.value)}
                  aria-label="Target Region"
                  className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-gray-400 mb-1">
                Target Keywords (comma-separated)
              </label>
              <input
                type="text"
                value={keywordsRaw}
                onChange={(e) => setKeywordsRaw(e.target.value)}
                aria-label="Target Keywords"
                className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[11px] text-gray-400 mb-1">
                <span>Agent Qualification Gate (minScore)</span>
                <span className="font-mono font-bold text-white">{minScore} / 100</span>
              </div>
              <input
                type="range"
                min={20}
                max={90}
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                aria-label="Minimum Qualification Score"
                className="w-full accent-emerald-400"
              />
            </div>
          </div>

          <div className="rounded-xl bg-white/5 border border-white/10 p-4 space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-emerald-300">
              2. Candidate Profile Under Evaluation
            </div>
            <div>
              <label className="block text-[11px] text-gray-400 mb-1">LinkedIn Headline</label>
              <input
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                aria-label="Candidate Headline"
                className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-gray-400 mb-1">Candidate Location</label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                aria-label="Candidate Location"
                className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-gray-400 mb-1">About / Snippet</label>
              <textarea
                rows={2}
                value={about}
                onChange={(e) => setAbout(e.target.value)}
                aria-label="Candidate Bio"
                className="w-full rounded-lg bg-black/60 border border-white/15 px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>
        </div>

        {/* Right: Real-Time 100-Point Score Breakdown + Shards */}
        <div className="space-y-4 flex flex-col justify-between">
          <div className="rounded-xl bg-black/60 border border-white/10 p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-gray-400 uppercase font-bold">
                  Deterministic ICP Score
                </div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span
                    data-testid="icp-total-score"
                    className="text-3xl font-extrabold font-mono text-white"
                  >
                    {result.totalScore}
                  </span>
                  <span className="text-xs text-gray-400 font-mono">/ 100 pts</span>
                </div>
              </div>

              <div className="flex flex-col items-end gap-1.5">
                <span
                  data-testid="icp-tier-badge"
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-extrabold uppercase ${
                    result.tier === 'hot'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : result.tier === 'warm'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  {result.tier} tier
                </span>

                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                    qualified ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {qualified ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Advances to Enrichment &amp; Draft
                    </>
                  ) : (
                    <>
                      <XCircle className="w-3.5 h-3.5" />
                      Filtered Out (&lt; {minScore} gate)
                    </>
                  )}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-white/10">
              {dimensionRows.map((row) => {
                const pct = Math.round((row.value / row.max) * 100)
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-gray-300">{row.label}</span>
                      <span className="font-mono text-gray-200">
                        {row.value} / {row.max}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-500 to-emerald-400 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="rounded-xl bg-white/5 border border-white/10 p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-violet-300">
              <Sparkles className="w-3.5 h-3.5" />
              Generated Search Shards ({shards.length} non-overlapping fan-out queries)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {shards.map((s, idx) => (
                <span
                  key={`${s}-${idx}`}
                  className="px-2 py-0.5 rounded bg-black/60 border border-white/10 text-[11px] font-mono text-gray-300"
                >
                  {s ? `+ "${s}"` : 'Base ICP Query'}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
