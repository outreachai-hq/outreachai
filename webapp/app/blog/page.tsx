import type { Metadata } from 'next'
import Link from 'next/link'
import {
  ArrowRight,
  BookOpen,
  Clock,
  Code2,
  Cpu,
  ExternalLink,
  GitFork,
  GitPullRequest,
  Rss,
  Sparkles,
  Star,
} from 'lucide-react'
import ArchitectureExplorer from '@/components/ArchitectureExplorer'
import {
  ENGINEERING_POSTS,
  GITHUB_REPO_URL,
  OPEN_SOURCE_TRACKS,
} from '@/lib/engineeringBlog'

export const metadata: Metadata = {
  title: 'Engineering & System Architecture Blog — Open Source AI Sales Infrastructure | OutreachAI',
  description:
    'Deep-dive systems engineering articles and interactive architecture blueprints behind OutreachAI: stateful Baileys WhatsApp WebSockets on serverless, PostgreSQL command buses, AI agent finite-state machines, Stripe outcome billing, and MCP servers.',
  keywords: [
    'outreachai engineering blog',
    'open source ai sales agent architecture',
    'nextjs whatsapp baileys architecture',
    'postgresql command bus',
    'model context protocol mcp server',
    'open source typescript projects',
  ],
  alternates: {
    canonical: '/blog',
    types: {
      'application/rss+xml': 'https://outreachai.in/blog/rss.xml',
    },
  },
  openGraph: {
    type: 'website',
    url: 'https://outreachai.in/blog',
    siteName: 'OutreachAI Engineering',
    title: 'OutreachAI Engineering & Open-Source Architecture Blog',
    description:
      'Explore the distributed systems, finite-state AI agents, native Baileys WhatsApp engine, and PostgreSQL architecture powering OutreachAI (Apache-2.0).',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'OutreachAI Engineering Blog' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OutreachAI Engineering & Open-Source Architecture Blog',
    description:
      'Interactive system architecture blueprints, real TypeScript/PostgreSQL deep-dives, and open-source contributor tracks.',
    images: ['/og-image.png'],
  },
}

const blogJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Blog',
  name: 'OutreachAI Engineering & Open-Source Architecture Blog',
  url: 'https://outreachai.in/blog',
  description:
    'Systems architecture deep-dives and open-source engineering notes from the OutreachAI team.',
  publisher: {
    '@type': 'Organization',
    name: 'OutreachAI',
    url: 'https://outreachai.in',
  },
  blogPost: ENGINEERING_POSTS.map((p) => ({
    '@type': 'BlogPosting',
    headline: p.title,
    description: p.subtitle,
    url: `https://outreachai.in/blog/${p.slug}`,
    author: { '@type': 'Organization', name: p.author },
  })),
}

export default function EngineeringBlogPage() {
  return (
    <div className="min-h-screen bg-white font-sans antialiased overflow-x-clip">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(blogJsonLd) }}
      />

      {/* Top Navigation */}
      <nav className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-14 md:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <div
                className="flex items-center justify-center w-8 h-8 rounded-lg shadow-sm"
                style={{ backgroundColor: '#0A66C2' }}
              >
                <span
                  className="text-white font-black text-[13px] leading-none"
                  style={{ fontFamily: 'Georgia, serif' }}
                >
                  in
                </span>
              </div>
              <span className="text-base sm:text-lg font-extrabold text-gray-900 tracking-tight">
                OutReachAI<span style={{ color: '#0A66C2' }}>.in</span>
              </span>
            </Link>
            <div className="hidden md:flex items-center gap-6 text-sm font-medium text-gray-600">
              <Link href="/features" className="hover:text-gray-900 transition-colors">
                Features
              </Link>
              <Link href="/blog" className="text-blue-600 font-bold">
                Engineering &amp; Architecture
              </Link>
              <Link href="/changelog" className="hover:text-gray-900 transition-colors">
                Changelog
              </Link>
              <a
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-gray-900 transition-colors"
              >
                GitHub
                <ExternalLink className="w-3.5 h-3.5 opacity-60" />
              </a>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs sm:text-sm font-semibold text-gray-800 transition-colors"
            >
              <Star className="w-3.5 h-3.5 text-amber-500" />
              Star on GitHub
            </a>
            <Link
              href="/signup"
              className="hidden sm:inline-flex items-center justify-center text-xs sm:text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-700 hover:to-violet-700 transition-all px-4 py-2 rounded-lg shadow-sm"
            >
              Try Live Sandbox
            </Link>
          </div>
        </div>
      </nav>

      {/* Dark Developer Hero */}
      <section className="relative overflow-hidden bg-gray-950 pt-14 sm:pt-20 pb-16 sm:pb-24">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[820px] h-[520px] bg-gradient-to-br from-blue-600/25 via-emerald-500/15 to-transparent rounded-full blur-3xl" />
        </div>

        <div className="relative max-w-6xl mx-auto px-4 md:px-6">
          <div className="flex flex-wrap items-center gap-2.5 mb-6">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              <Code2 className="w-3.5 h-3.5" />
              100% Open Source · Apache-2.0 License
            </span>
            <Link
              href="/blog/rss.xml"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-white/10 hover:bg-white/15 text-gray-300 border border-white/10 transition-colors"
            >
              <Rss className="w-3 h-3 text-orange-400" />
              RSS Feed
            </Link>
          </div>

          <h1 className="text-3xl sm:text-5xl md:text-6xl font-extrabold text-white tracking-tight leading-[1.08] max-w-4xl mb-6">
            Inside the Architecture of{' '}
            <span className="bg-gradient-to-r from-blue-400 via-emerald-400 to-violet-400 bg-clip-text text-transparent">
              Autonomous Multi-Channel Outreach
            </span>
          </h1>

          <p className="text-base sm:text-lg md:text-xl text-gray-300 max-w-3xl leading-relaxed mb-8">
            No black-box SaaS wrappers. Explore how we engineered stateful multi-device WhatsApp
            WebSockets across stateless Lambdas, deterministic AI agent state machines, cryptographic
            PII escrow, and native Model Context Protocol (MCP) tools in TypeScript &amp; PostgreSQL.
          </p>

          <div className="flex flex-wrap items-center gap-3 mb-12">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm bg-white text-gray-950 hover:bg-gray-100 transition-colors shadow-lg"
            >
              <GitFork className="w-4 h-4" />
              Explore outreachai-hq/outreachai
              <ExternalLink className="w-3.5 h-3.5 opacity-70" />
            </a>
            <a
              href="#contributor-tracks"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl font-bold text-sm bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 transition-colors"
            >
              <GitPullRequest className="w-4 h-4" />
              Browse Good First Issues (6)
            </a>
            <a
              href="#architecture-map"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl font-semibold text-sm bg-white/10 hover:bg-white/15 text-white border border-white/15 transition-colors"
            >
              <Cpu className="w-4 h-4" />
              Interactive System Blueprint
            </a>
          </div>

          {/* Engineering Telemetry Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 pt-6 border-t border-white/10">
            {[
              { value: 'Next.js 16 + PG 16', label: 'Unified Full-Stack Monorepo' },
              { value: '48 Migrations', label: 'Idempotent Zero-Downtime DDL' },
              { value: '669 + 15 E2E', label: 'Automated Vitest & Playwright Specs' },
              { value: 'Apache-2.0', label: 'Self-Hostable & Fork-Friendly' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl bg-white/5 border border-white/10 p-3.5 sm:p-4"
              >
                <div className="text-base sm:text-xl font-extrabold text-white font-mono">
                  {stat.value}
                </div>
                <div className="text-xs text-gray-400 mt-0.5">{stat.label}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Section 1: Interactive System Architecture Blueprint */}
      <section id="architecture-map" className="py-16 sm:py-20 bg-gray-50 border-b border-gray-200">
        <div className="max-w-6xl mx-auto px-4 md:px-6 space-y-8">
          <div className="max-w-3xl">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 mb-3">
              <Sparkles className="w-3.5 h-3.5" />
              System Design Blueprint
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold text-gray-900 tracking-tight">
              How OutreachAI Works Under the Hood
            </h2>
            <p className="text-gray-600 text-base sm:text-lg mt-2 leading-relaxed">
              Click any layer of the stack below to inspect real production code paths, concurrency
              guarantees, and direct links into our GitHub repository.
            </p>
          </div>

          <ArchitectureExplorer />
        </div>
      </section>

      {/* Section 2: Engineering Deep-Dive Articles */}
      <section className="py-16 sm:py-20 bg-white">
        <div className="max-w-6xl mx-auto px-4 md:px-6 space-y-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-violet-100 text-violet-800 mb-3">
                <BookOpen className="w-3.5 h-3.5" />
                Engineering Deep-Dives
              </span>
              <h2 className="text-2xl sm:text-4xl font-extrabold text-gray-900 tracking-tight">
                Architecture Notes &amp; Postmortems
              </h2>
            </div>
            <p className="text-sm text-gray-500 max-w-md">
              Written by engineers for engineers — real schemas, real race conditions, and zero fluff.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {ENGINEERING_POSTS.map((post, idx) => (
              <Link
                key={post.slug}
                href={`/blog/${post.slug}`}
                className={`group rounded-2xl border p-6 sm:p-7 transition-all flex flex-col justify-between gap-5 ${
                  idx === 0
                    ? 'md:col-span-2 bg-gradient-to-br from-slate-950 via-gray-900 to-slate-950 text-white border-gray-800 shadow-xl hover:ring-2 hover:ring-blue-500/40'
                    : 'bg-white text-gray-900 border-gray-200 hover:border-blue-400 hover:shadow-lg'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`px-2.5 py-0.5 rounded-full font-bold ${
                        idx === 0
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                          : 'bg-blue-50 text-blue-700 border border-blue-100'
                      }`}
                    >
                      {idx === 0 ? 'Featured Architecture Deep-Dive' : post.category}
                    </span>
                    <span className={idx === 0 ? 'text-gray-400' : 'text-gray-500'}>
                      {post.publishedAt}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono ${
                        idx === 0 ? 'text-gray-400' : 'text-gray-500'
                      }`}
                    >
                      <Clock className="w-3 h-3" />
                      {post.readTime}
                    </span>
                  </div>

                  <h3
                    className={`font-extrabold leading-snug group-hover:text-blue-500 transition-colors ${
                      idx === 0 ? 'text-xl sm:text-2xl text-white group-hover:text-blue-300' : 'text-lg sm:text-xl'
                    }`}
                  >
                    {post.title}
                  </h3>

                  <p
                    className={`text-sm leading-relaxed ${
                      idx === 0 ? 'text-gray-300 max-w-4xl' : 'text-gray-600'
                    }`}
                  >
                    {post.subtitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-current/10">
                  <div className="flex flex-wrap gap-1.5">
                    {post.tags.slice(0, 4).map((tag) => (
                      <span
                        key={tag}
                        className={`text-[11px] font-mono px-2 py-0.5 rounded ${
                          idx === 0 ? 'bg-white/10 text-gray-300' : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-bold ${
                      idx === 0 ? 'text-emerald-300' : 'text-blue-600'
                    }`}
                  >
                    Read Architecture Post
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3: Open-Source Contributor Radar & Good First Issues */}
      <section
        id="contributor-tracks"
        className="py-16 sm:py-20 bg-gray-950 text-white border-t border-white/10"
      >
        <div className="max-w-6xl mx-auto px-4 md:px-6 space-y-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 mb-3">
                <GitPullRequest className="w-3.5 h-3.5" />
                Open-Source Contributor Roadmap
              </span>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
                Build With Us: High-Impact Engineering Tracks
              </h2>
              <p className="text-gray-400 text-sm sm:text-base mt-2 leading-relaxed">
                Whether you love distributed locks in PostgreSQL, LLM agent state machines, MCP tool
                protocols, or crisp React 19 interfaces — pick a scoped entrypoint below and open a PR.
              </p>
            </div>
            <a
              href={`${GITHUB_REPO_URL}/blob/main/CONTRIBUTING.md`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 border border-white/15 transition-colors"
            >
              Read CONTRIBUTING.md
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {OPEN_SOURCE_TRACKS.map((track) => {
              const diffBadge =
                track.difficulty === 'Good First Issue'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                  : track.difficulty === 'Intermediate'
                    ? 'bg-blue-500/20 text-blue-300 border-blue-500/30'
                    : 'bg-violet-500/20 text-violet-300 border-violet-500/30'

              return (
                <div
                  key={track.title}
                  className="rounded-2xl border border-white/10 bg-white/5 p-5 flex flex-col justify-between gap-4 hover:border-emerald-400/50 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${diffBadge}`}
                      >
                        {track.difficulty}
                      </span>
                      <span className="text-[11px] font-mono text-gray-400">{track.area}</span>
                    </div>
                    <h3 className="text-base font-extrabold text-white leading-snug">
                      {track.title}
                    </h3>
                    <p className="text-xs text-gray-300 leading-relaxed">{track.summary}</p>
                  </div>

                  <div className="space-y-3 pt-3 border-t border-white/10">
                    <div className="flex flex-wrap gap-1.5">
                      {track.skills.map((s) => (
                        <span
                          key={s}
                          className="px-2 py-0.5 rounded bg-black/50 text-[10px] font-mono text-gray-300 border border-white/10"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={`${GITHUB_REPO_URL}/blob/main/${track.entrypointPath}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-mono text-blue-300 hover:underline truncate"
                        title={track.entrypointPath}
                      >
                        {track.entrypointPath}
                      </a>
                      <a
                        href={`${GITHUB_REPO_URL}/issues/new?title=${encodeURIComponent(`[OSS] ${track.title}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold text-emerald-300 hover:text-emerald-200 shrink-0"
                      >
                        Claim
                        <ArrowRight className="w-3 h-3" />
                      </a>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-black border-t border-white/10 py-10">
        <div className="max-w-6xl mx-auto px-4 md:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-gray-500">
          <p>© 2026 OutreachAI.in · Open Source under Apache-2.0</p>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <Link href="/" className="hover:text-gray-300 transition-colors">
              Home
            </Link>
            <Link href="/features" className="hover:text-gray-300 transition-colors">
              Features
            </Link>
            <Link href="/changelog" className="hover:text-gray-300 transition-colors">
              Changelog
            </Link>
            <Link href="/blog/rss.xml" className="hover:text-gray-300 transition-colors">
              RSS
            </Link>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-gray-300 transition-colors"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  )
}
