import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'About OutreachAI — Built by Founders, for Founders',
  description: 'OutreachAI — built by founders, for founders. Learn why we built an AI-powered B2B outreach platform with LinkedIn automation, cold email, CRM, and MCP support that is free during beta.',
  keywords: ['about outreachai', 'indian b2b outreach tool', 'byok ai outreach', 'mcp outreach platform', 'free sales automation'],
  alternates: { canonical: '/about' },
  openGraph: {
    type: 'website',
    url: 'https://outreachai.in/about',
    siteName: 'OutreachAI',
    title: 'About OutreachAI — Built by Founders, for Founders',
    description: 'Learn why we built an AI-first LinkedIn and cold email outreach platform with native MCP support — free during beta.',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'About OutreachAI' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'About OutreachAI — Built by Founders, for Founders',
    description: 'Learn why we built an AI-first LinkedIn and cold email outreach platform — free during beta.',
    images: ['/og-image.png'],
  },
}

const aboutJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://outreachai.in' },
        { '@type': 'ListItem', position: 2, name: 'About', item: 'https://outreachai.in/about' },
      ],
    },
    {
      '@type': 'AboutPage',
      '@id': 'https://outreachai.in/about#webpage',
      url: 'https://outreachai.in/about',
      name: 'About OutreachAI',
      description: 'Built by founders, for founders. OutreachAI is an AI-first B2B outreach platform with LinkedIn automation, cold email sequences, CRM pipeline, and native MCP support.',
      mainEntity: { '@id': 'https://outreachai.in/#org' },
    },
  ],
}

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-white font-sans antialiased overflow-x-clip">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(aboutJsonLd) }}
      />
      {/* Nav */}
      <nav className="sticky top-0 z-50 bg-white/90 backdrop-blur border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2">
          <Link href="/" className="flex items-center gap-2 shrink-0">
            <div className="flex items-center justify-center w-8 h-8 rounded-lg shadow-sm" style={{ backgroundColor: '#0A66C2' }}>
              <span className="text-white font-black text-[13px] leading-none" style={{ fontFamily: 'Georgia, serif' }}>in</span>
            </div>
            <span className="text-base sm:text-lg font-extrabold text-gray-900 tracking-tight">
              OutReachAI<span style={{ color: '#0A66C2' }}>.in</span>
            </span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Link href="/features" className="hidden sm:inline-flex items-center min-h-[40px] text-sm font-medium text-gray-600 hover:text-gray-900 px-3 py-2">Features</Link>
            <Link href="/login" className="inline-flex items-center min-h-[40px] text-xs sm:text-sm font-medium text-gray-600 hover:text-gray-900 px-2.5 sm:px-3 py-2 whitespace-nowrap">Log in</Link>
            <Link href="/signup" className="inline-flex items-center justify-center min-h-[40px] text-xs sm:text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-violet-600 px-3 sm:px-4 py-2 rounded-lg shadow-sm whitespace-nowrap">
              Start free
            </Link>
          </div>
        </div>
      </nav>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-20">
        <div className="mb-10 sm:mb-12">
          <p className="text-sm font-semibold text-blue-600 uppercase tracking-widest mb-3">About</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-gray-900 tracking-tight mb-5 sm:mb-6">
            Built by founders, for founders.
          </h1>
          <p className="text-base sm:text-xl text-gray-500 leading-relaxed">
            OutReachAI was built because cold outreach is broken — and we got tired of tools that were either too expensive, too American, or too manual for the way Indian sales teams actually work.
          </p>
        </div>

        <div className="space-y-10 text-gray-700 leading-relaxed">
          <div>
            <h2 className="text-xl font-bold text-gray-900 mb-3">The problem we&apos;re solving</h2>
            <p>
              Most LinkedIn outreach tools charge $100+/month for features that were designed for US enterprise SDR teams. Indian founders and sales teams are sending copy-paste messages and manually tracking follow-ups in spreadsheets. The result? Low reply rates, wasted hours, and burned bridges with great prospects.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-bold text-gray-900 mb-3">What we built</h2>
            <p className="mb-4">
              OutReachAI is an AI-first outreach platform that connects directly to your LinkedIn workflow. It reads your prospect&apos;s profile and recent posts to generate a genuinely personalised opening line — not a template, not a mail-merge. Then it runs your follow-up sequence automatically, pausing the moment someone replies.
            </p>
            <p>
              We&apos;re also the first outreach platform with native <strong>MCP (Model Context Protocol)</strong> support — meaning you can connect Claude Desktop or Claude Code directly to your OutReachAI account and run your entire pipeline as an AI agent.
            </p>
          </div>

          <div>
            <h2 className="text-xl font-bold text-gray-900 mb-3">Our principles</h2>
            <ul className="space-y-3">
              <li className="flex items-start gap-3">
                <span className="text-blue-600 font-bold mt-0.5">→</span>
                <span><strong>BYOK (Bring Your Own Key)</strong> — We never mark up AI costs. You pay Anthropic, OpenAI or Google (Gemini) directly.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-blue-600 font-bold mt-0.5">→</span>
                <span><strong>You control sending</strong> — Send LinkedIn messages yourself or turn on autopilot. LinkedIn restricts automation, so use it with care.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-blue-600 font-bold mt-0.5">→</span>
                <span><strong>Free during beta</strong> — We launched on Product Hunt with everything free. No credit card, no limits, no tricks.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="text-blue-600 font-bold mt-0.5">→</span>
                <span><strong>Made in India</strong> — Priced in INR, built for Indian timezones, supported by people who understand the Indian B2B market.</span>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-xl font-bold text-gray-900 mb-3">Get in touch</h2>
            <p>
              We read every email. Reach us at{' '}
              <a href="mailto:outreachai.in@gmail.com" className="text-blue-600 underline font-medium">
                outreachai.in@gmail.com
              </a>
              {' '}— whether it&apos;s feedback, a bug report, or just to say hello.
            </p>
          </div>
        </div>

        <div className="mt-12 sm:mt-16 pt-8 sm:pt-10 border-t border-gray-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
          <Link
            href="/signup"
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-[48px] bg-gradient-to-r from-blue-600 to-violet-600 text-white font-bold px-6 py-3 rounded-xl shadow-sm hover:from-blue-700 hover:to-violet-700 transition-all"
          >
            Get started free →
          </Link>
          <Link href="/" className="inline-flex items-center justify-center min-h-[44px] text-sm text-gray-500 hover:text-gray-700 transition-colors">
            ← Back to home
          </Link>
        </div>
      </div>

      <footer className="bg-black border-t border-white/5 py-8 mt-12 sm:mt-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-xs text-gray-600">© 2025 OutReachAI.in · Made with ❤️ in India</p>
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-gray-600">
            <Link href="/features" className="hover:text-gray-400 transition-colors">Features</Link>
            <Link href="/privacy" className="hover:text-gray-400 transition-colors">Privacy policy</Link>
            <Link href="/terms" className="hover:text-gray-400 transition-colors">Terms of service</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}
