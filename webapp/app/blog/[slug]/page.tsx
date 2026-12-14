import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitFork,
  Lightbulb,
  Star,
} from 'lucide-react'
import IcpScoringPlayground from '@/components/IcpScoringPlayground'
import {
  ENGINEERING_POSTS,
  GITHUB_REPO_URL,
  getEngineeringPostBySlug,
} from '@/lib/engineeringBlog'

export function generateStaticParams() {
  return ENGINEERING_POSTS.map((post) => ({ slug: post.slug }))
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const post = getEngineeringPostBySlug(slug)
  if (!post) {
    return { title: 'Post Not Found | OutreachAI Engineering' }
  }

  return {
    title: `${post.title} | OutreachAI Engineering`,
    description: post.subtitle,
    keywords: post.tags,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      type: 'article',
      url: `https://outreachai.in/blog/${post.slug}`,
      siteName: 'OutreachAI Engineering',
      title: post.title,
      description: post.subtitle,
      images: [{ url: '/og-image.png', width: 1200, height: 630, alt: post.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.title,
      description: post.subtitle,
      images: ['/og-image.png'],
    },
  }
}

export default async function EngineeringPostPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const postIndex = ENGINEERING_POSTS.findIndex((p) => p.slug === slug)
  if (postIndex === -1) notFound()

  const post = ENGINEERING_POSTS[postIndex]
  const nextPost = ENGINEERING_POSTS[(postIndex + 1) % ENGINEERING_POSTS.length]

  const articleJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: post.title,
    description: post.subtitle,
    author: { '@type': 'Organization', name: post.author },
    publisher: { '@type': 'Organization', name: 'OutreachAI', url: 'https://outreachai.in' },
    url: `https://outreachai.in/blog/${post.slug}`,
    keywords: post.tags.join(', '),
  }

  return (
    <div className="min-h-screen bg-white font-sans antialiased overflow-x-clip">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
      />

      {/* Top Nav */}
      <nav className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-gray-100">
        <div className="max-w-5xl mx-auto px-4 md:px-6 h-14 md:h-16 flex items-center justify-between gap-3">
          <Link
            href="/blog"
            className="inline-flex items-center gap-2 text-sm font-bold text-gray-700 hover:text-gray-950 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Engineering &amp; Architecture
          </Link>
          <div className="flex items-center gap-2">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-semibold text-gray-800"
            >
              <Star className="w-3.5 h-3.5 text-amber-500" />
              Star Repo
            </a>
            <Link
              href="/signup"
              className="inline-flex items-center px-3.5 py-1.5 rounded-lg text-xs font-bold text-white bg-gradient-to-r from-blue-600 to-violet-600"
            >
              Try Live
            </Link>
          </div>
        </div>
      </nav>

      {/* Article Header */}
      <header className="bg-gray-950 text-white py-12 sm:py-16 border-b border-gray-800">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="px-3 py-1 rounded-full font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
              {post.category}
            </span>
            <span className="text-gray-400">{post.publishedAt}</span>
            <span className="inline-flex items-center gap-1 font-mono text-gray-400">
              <Clock className="w-3.5 h-3.5" />
              {post.readTime}
            </span>
          </div>

          <h1 className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-tight leading-tight">
            {post.title}
          </h1>

          <p className="text-base sm:text-lg text-gray-300 leading-relaxed">{post.subtitle}</p>

          <div className="pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-4 text-xs text-gray-400">
            <div>
              <span className="font-bold text-white">{post.author}</span> · {post.authorRole}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {post.tags.map((t) => (
                <span key={t} className="px-2 py-0.5 rounded bg-white/10 font-mono text-gray-300">
                  #{t}
                </span>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Article Body */}
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-10">
        {/* TL;DR Key Architectural Takeaways */}
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 sm:p-6 space-y-3">
          <div className="text-xs font-extrabold uppercase tracking-wider text-emerald-800">
            TL;DR — Key Architectural Takeaways
          </div>
          <ul className="space-y-2">
            {post.keyTakeaways.map((item) => (
              <li key={item} className="flex items-start gap-2.5 text-sm text-gray-800 leading-relaxed">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Source Files Referenced */}
        <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 sm:p-5 space-y-2.5">
          <div className="text-xs font-bold uppercase tracking-wider text-gray-500">
            Referenced Implementation Files in outreachai-hq/outreachai
          </div>
          <div className="flex flex-wrap gap-2">
            {post.relatedFiles.map((f) => (
              <a
                key={f.path}
                href={`${GITHUB_REPO_URL}/blob/main/${f.path}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 hover:border-blue-400 text-xs font-mono text-blue-700 transition-colors"
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                <span>{f.label}</span>
                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
              </a>
            ))}
          </div>
        </div>

        {/* Interactive Live Engine Playground (when enabled for this post) */}
        {post.interactiveWidget === 'icp-playground' && <IcpScoringPlayground />}

        {/* Sections */}
        {post.sections.map((sec) => (
          <section key={sec.heading} className="space-y-4">
            <h2 className="text-xl sm:text-2xl font-extrabold text-gray-900 tracking-tight">
              {sec.heading}
            </h2>
            {sec.paragraphs.map((p, idx) => (
              <p key={idx} className="text-gray-700 text-base leading-relaxed">
                {p}
              </p>
            ))}

            {sec.bullets && (
              <ul className="space-y-2 pl-1">
                {sec.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2.5 text-sm sm:text-base text-gray-700">
                    <span className="text-blue-600 font-bold mt-0.5">•</span>
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            )}

            {sec.diagram && (
              <div className="rounded-2xl border border-gray-800 bg-gray-950 overflow-hidden my-4">
                <div className="px-4 py-2 bg-white/5 border-b border-white/10 text-[11px] font-mono text-gray-400">
                  Architecture Topology
                </div>
                <pre className="p-4 text-[11px] sm:text-xs font-mono text-blue-200 overflow-x-auto leading-relaxed">
                  <code>{sec.diagram}</code>
                </pre>
              </div>
            )}

            {sec.codeSnippet && (
              <div className="rounded-2xl border border-gray-800 bg-gray-950 overflow-hidden my-4">
                {sec.codeTitle && (
                  <div className="px-4 py-2 bg-white/5 border-b border-white/10 text-[11px] font-mono text-gray-300">
                    {sec.codeTitle}
                  </div>
                )}
                <pre className="p-4 text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
                  <code>{sec.codeSnippet}</code>
                </pre>
              </div>
            )}

            {sec.callout && (
              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4 sm:p-5 flex items-start gap-3">
                <Lightbulb className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-bold text-indigo-950">{sec.callout.title}</div>
                  <p className="text-xs sm:text-sm text-indigo-900 leading-relaxed">
                    {sec.callout.body}
                  </p>
                </div>
              </div>
            )}
          </section>
        ))}

        {/* Open-Source Contribute Card */}
        <div className="rounded-2xl bg-gray-950 text-white p-6 sm:p-8 space-y-4 border border-gray-800">
          <div className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-400">
            Apache-2.0 Open Source
          </div>
          <h3 className="text-xl sm:text-2xl font-extrabold">
            Spot an optimization or want to extend this subsystem?
          </h3>
          <p className="text-sm text-gray-300 leading-relaxed">
            OutreachAI is built in the open. Fork the repo, spin up Postgres + Next.js in 5 minutes,
            and send a pull request — we review community PRs daily.
          </p>
          <div className="flex flex-wrap gap-3 pt-1">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-white text-gray-950 hover:bg-gray-100"
            >
              <GitFork className="w-4 h-4" />
              Fork on GitHub
            </a>
            <Link
              href="/blog#contributor-tracks"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30"
            >
              View Good First Issues
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        {/* Next Post Navigation */}
        {nextPost && (
          <div className="pt-6 border-t border-gray-200">
            <div className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">
              Up Next in Engineering
            </div>
            <Link
              href={`/blog/${nextPost.slug}`}
              className="group flex items-center justify-between gap-4 rounded-2xl border border-gray-200 p-5 hover:border-blue-400 transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-blue-600 mb-1">{nextPost.category}</div>
                <div className="text-base font-extrabold text-gray-900 group-hover:text-blue-600 transition-colors">
                  {nextPost.title}
                </div>
              </div>
              <ArrowRight className="w-5 h-5 text-gray-400 group-hover:text-blue-600 shrink-0" />
            </Link>
          </div>
        )}
      </main>
    </div>
  )
}
