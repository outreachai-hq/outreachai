'use client'

import { AlertTriangle, Download, ExternalLink, Star, Users, Zap } from 'lucide-react'
import { CHROME_STORE_URL } from '@/lib/extension'

const FEATURES = [
  { icon: Zap, title: '1-Click Bulk Auto-DM Autopilot (v1.7)', desc: 'Automatically opens each extracted LinkedIn lead and sends your personalized DM or connection note hands-free.' },
  { icon: Users, title: 'Auto-sync to dashboard', desc: 'Contacts and LinkedIn replies push straight into your Unified Inbox — zero manual copy-paste.' },
  { icon: Star, title: 'AI reply & meeting booking', desc: 'Inbound LinkedIn replies automatically draft conversational responses with your /meet booking link.' },
]

const EXTENSION_VERSION = '1.7'
const EXTENSION_ZIP_URL = `/outreachai-extension-v${EXTENSION_VERSION}.zip`

const INSTALL_STEPS = [
  <>Click <a href={EXTENSION_ZIP_URL} download className="text-blue-600 dark:text-blue-400 font-semibold hover:underline">Download Autopilot v{EXTENSION_VERSION} (.zip)</a> above and <strong>Unzip / Extract All</strong> so you have the <code className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs">outreachai-extension-v{EXTENSION_VERSION}</code> folder.</>,
  <>Open <code className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs">chrome://extensions</code> in Chrome&apos;s address bar, and <strong>turn OFF / Remove any older Web Store version</strong> of OutreachAI.</>,
  <>Turn ON <strong>Developer mode</strong> (toggle in the top-right corner of <code className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs">chrome://extensions</code>).</>,
  <>Click <strong>Load unpacked</strong> (top-left) and select your unzipped <code className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs">outreachai-extension-v{EXTENSION_VERSION}</code> folder (the folder containing <code className="px-1 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs">manifest.json</code>).</>,
  <>Go back to <strong>LinkedIn Finder</strong> and click <strong>⚡ 1-Click Auto-Send DMs</strong> — Chrome will automatically message all leads hands-free!</>,
]

const extensionJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://outreachai.in' },
        { '@type': 'ListItem', position: 2, name: 'Chrome Extension', item: 'https://outreachai.in/download-extension' },
      ],
    },
  ],
}

export default function DownloadExtensionPage() {
  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-2xl overflow-x-clip">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(extensionJsonLd) }}
      />
      <div className="mb-6 sm:mb-8">
        <div className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800/50 mb-4">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
          Latest v{EXTENSION_VERSION} · 1-Click Auto-DM Enabled
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">OutreachAI Autopilot for LinkedIn (v{EXTENSION_VERSION})</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Install v{EXTENSION_VERSION} below to send bulk LinkedIn DMs automatically in 1 click without manually clicking Send on each lead.
        </p>
      </div>

      {/* Primary v1.7 Autopilot Download Card */}
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-4 sm:p-6 mb-5 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
        <div className="flex items-center gap-4 flex-1 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/extension-icon-128.png" alt="OutreachAI Extension Icon" width={56} height={56} className="w-12 h-12 sm:w-14 sm:h-14 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="font-bold text-gray-900 dark:text-white">OutreachAI Autopilot v{EXTENSION_VERSION}</p>
            <p className="text-xs text-blue-700 dark:text-blue-300 mt-0.5 font-medium">Recommended · Includes 1-Click Hands-Free Auto-DM</p>
          </div>
        </div>
        <a
          href={EXTENSION_ZIP_URL}
          download
          className="inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors flex-shrink-0 shadow-sm"
        >
          <Download className="w-4 h-4" />
          Download v{EXTENSION_VERSION} (.zip)
        </a>
      </div>

      {/* Important Conflict Warning */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/90 dark:border-amber-800/60 dark:bg-amber-950/30 px-4 py-3 mb-6 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
        <span>
          <strong>Important:</strong> The Chrome Web Store still serves v1.5 (manual fill only). Turn OFF the Web Store extension in <code className="font-mono">chrome://extensions</code> and load <strong>v{EXTENSION_VERSION}</strong> below so 1-Click Auto-Send runs automatically!
        </span>
      </div>

      {/* 30-second Load Unpacked steps */}
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-6 mb-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-4">30-Second Setup in Chrome</h2>
        <ol className="space-y-3">
          {INSTALL_STEPS.map((step, i) => (
            <li key={i} className="flex items-start gap-3 text-sm text-gray-600 dark:text-gray-300">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-900 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center justify-center">{i + 1}</span>
              <span className="pt-0.5 min-w-0 break-words">{step}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Features */}
      <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-6 mb-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-5">What you get</h2>
        <ul className="space-y-5">
          {FEATURES.map((f, i) => (
            <li key={i} className="flex items-start gap-4">
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-blue-50 dark:bg-blue-900 flex items-center justify-center">
                <f.icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{f.title}</p>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">{f.desc}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="text-xs text-gray-400 text-center">
        Prefer manual-only v1.5 from the Chrome Web Store?{' '}
        <a href={CHROME_STORE_URL} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline inline-flex items-center gap-0.5">
          Open Web Store <ExternalLink className="w-3 h-3" />
        </a>
      </p>
    </div>
  )
}
