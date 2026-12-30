import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'OutreachAI Privacy Policy — how we collect, encrypt, store, and protect your account, LinkedIn prospect, and email credential data.',
  alternates: { canonical: '/privacy' },
  openGraph: {
    type: 'website',
    url: 'https://outreachai.in/privacy',
    siteName: 'OutreachAI',
    title: 'Privacy Policy | OutreachAI',
    description: 'How OutreachAI handles your account data, Chrome extension data, AES-256-GCM encrypted credentials, and deletion rights.',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'OutreachAI Privacy Policy' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Privacy Policy | OutreachAI',
    description: 'How OutreachAI handles your account data, Chrome extension data, and privacy rights.',
    images: ['/og-image.png'],
  },
}

const privacyJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://outreachai.in' },
    { '@type': 'ListItem', position: 2, name: 'Privacy Policy', item: 'https://outreachai.in/privacy' },
  ],
}

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-white font-sans antialiased overflow-x-clip">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(privacyJsonLd) }}
      />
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
            <Link href="/login" className="inline-flex items-center min-h-[40px] text-xs sm:text-sm font-medium text-gray-600 hover:text-gray-900 px-2.5 sm:px-3 py-2 whitespace-nowrap">Log in</Link>
            <Link href="/signup" className="inline-flex items-center justify-center min-h-[40px] text-xs sm:text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-violet-600 px-3 sm:px-4 py-2 rounded-lg shadow-sm whitespace-nowrap">
              Start free
            </Link>
          </div>
        </div>
      </nav>

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-16 text-gray-800 break-words">
        <h1 className="text-2xl sm:text-3xl font-bold mb-2">Privacy Policy</h1>
        <p className="text-sm text-gray-500 mb-8 sm:mb-10">Last updated: December 30, 2026</p>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">1. Overview</h2>
        <p className="leading-relaxed">OutReachAI (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) operates outreachai.in and the OutreachAI for LinkedIn Chrome extension. This policy explains what data we collect, how we use it, and your rights.</p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">2. Data We Collect</h2>
        <ul className="list-disc pl-6 space-y-2 leading-relaxed">
          <li><strong>Account data:</strong> Name, email address, and hashed password when you sign up.</li>
          <li><strong>LinkedIn prospect data:</strong> Name, headline, company, and LinkedIn URL of contacts you choose to save via the Chrome extension.</li>
          <li><strong>Email credentials:</strong> SMTP/IMAP credentials you optionally connect for outreach campaigns. Passwords are encrypted at rest using AES-256-GCM.</li>
          <li><strong>Usage data:</strong> Campaign activity, sent messages, and reply status for your own analytics dashboard.</li>
          <li><strong>Product analytics:</strong> When you use outreachai.in we record the pages you open and key actions (such as signing in, running the agent, or starting a bulk send), with your account ID, name, email, browser, device and approximate location. We do not send your prospects&rsquo; details or your message content, and we do not record your screen.</li>
          <li><strong>Web app AI API keys:</strong> If you choose to save an Anthropic, OpenAI, or Google (Gemini) API key in dashboard Settings for server-side AI features, it is encrypted at rest using AES-256-GCM in our database and decrypted per request to call your chosen provider.</li>
          <li><strong>Billing &amp; ledger records:</strong> Prepaid credit top-ups, outcome charges, and dispute/refund audit entries when using the Booked AI Sales Agent.</li>
          <li><strong>Extension storage:</strong> In the Chrome extension, your login token and extension AI API key are stored locally in your browser via <code>chrome.storage.local</code> and never transmitted to our servers.</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">3. How We Use Your Data</h2>
        <ul className="list-disc pl-6 space-y-2 leading-relaxed">
          <li>To provide and operate the OutReachAI service.</li>
          <li>To sync LinkedIn contacts you explicitly save to your dashboard.</li>
          <li>To send outreach emails on your behalf using your connected email account.</li>
          <li>To understand how the product is used and improve it.</li>
          <li>To send transactional emails (e.g. password reset) via Resend.</li>
          <li>We do <strong>not</strong> sell, rent, or share your data with third parties for marketing purposes.</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">4. Chrome Extension — Data Practices</h2>
        <ul className="list-disc pl-6 space-y-2 leading-relaxed">
          <li>The extension reads LinkedIn profile pages only when you are actively viewing them.</li>
          <li>No keystrokes, mouse activity, or browsing history is collected.</li>
          <li>AI personalization calls triggered inside the Chrome extension are made directly from your browser to Anthropic, OpenAI or Google (Gemini) using your extension-local key.</li>
          <li>Contact data is only synced to your OutReachAI dashboard when you explicitly click <em>&ldquo;Log as Sent&rdquo;</em>.</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">5. Data Storage & Security</h2>
        <p className="leading-relaxed">Your data is stored in a PostgreSQL database hosted on Neon (AWS ap-southeast-1). Email credentials and any web app AI API keys saved in Settings are encrypted using AES-256-GCM before storage. We use HTTPS for all data in transit.</p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">6. Data Retention & Deletion</h2>
        <p className="leading-relaxed">You can delete your account and all associated data at any time from Settings. Upon deletion, all your data is permanently removed from our systems within 30 days.</p>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">7. Third-Party Services</h2>
        <ul className="list-disc pl-6 space-y-2 leading-relaxed">
          <li><strong>Neon / PostgreSQL</strong> — Primary database hosting</li>
          <li><strong>Vercel</strong> — Application hosting</li>
          <li><strong>Stripe</strong> — Payment checkout, prepaid credit packs, and outcome usage metering</li>
          <li><strong>Mixpanel</strong> — Product analytics for the web app (pages opened and key actions). Honors your browser&rsquo;s Do Not Track setting</li>
          <li><strong>Exa AI</strong> — Public B2B profile discovery for ICP prospecting</li>
          <li><strong>Resend</strong> — Transactional email delivery and agent pause alerts</li>
          <li><strong>Anthropic / OpenAI / Google (Gemini)</strong> — AI draft generation, reply classification, and objection handling (client-side directly from the Chrome extension, or server-side in the web app using your encrypted Settings key or platform configuration)</li>
        </ul>
      </section>

      <section className="mb-8">
        <h2 className="text-xl font-semibold mb-3">8. Contact</h2>
        <p className="leading-relaxed">For privacy questions or data deletion requests, email us at <a href="mailto:outreachai.in@gmail.com" className="text-blue-600 underline break-all">outreachai.in@gmail.com</a>.</p>
      </section>
      </div>
    </div>
  )
}
