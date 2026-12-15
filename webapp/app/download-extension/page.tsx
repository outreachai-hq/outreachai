'use client'

import { CheckCircle2, Download, ExternalLink, Star, Users, Zap } from 'lucide-react'
import { CHROME_STORE_URL } from '@/lib/extension'

const FEATURES = [
  { icon: Zap, title: '1-Click Auto-Send LinkedIn DMs', desc: 'Click one button in LinkedIn Finder and your personalized messages deliver automatically.' },
  { icon: Users, title: 'Zero Setup — Connects Automatically', desc: 'Uses your signed-in OutReachAI account automatically — no API keys or developer settings needed.' },
  { icon: Star, title: 'Auto-Sync Replies & Book Meetings', desc: 'Prospect replies sync straight to your Unified Inbox with your /meet booking link ready.' },
]

const SIMPLE_STEPS = [
  'Click "Add to Chrome" above and confirm "Add extension" in Chrome.',
  'Make sure you are signed in to LinkedIn in your Chrome browser.',
  'Open LinkedIn Finder in OutReachAI and click "⚡ 1-Click Send Connection Requests" — that’s it!',
]

const EXTENSION_VERSION = '2.0'
const EXTENSION_ZIP_URL = `/outreachai-extension-v${EXTENSION_VERSION}.zip`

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
        <div className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 dark:border-emerald-800/50 mb-4">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          1-Click Chrome Install · Zero Setup
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
          OutReachAI for LinkedIn
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Add to Chrome in one click — connects to your account automatically with zero configuration.
        </p>
      </div>

      {/* Simple 1-Click Chrome Web Store Card */}
      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-2xl p-5 sm:p-6 mb-6 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
        <div className="flex items-center gap-4 flex-1 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/extension-icon-128.png"
            alt="OutreachAI Extension Icon"
            width={56}
            height={56}
            className="w-12 h-12 sm:w-14 sm:h-14 flex-shrink-0"
          />
          <div className="flex-1 min-w-0">
            <p className="font-bold text-gray-900 dark:text-white text-base">OutreachAI for LinkedIn (v{EXTENSION_VERSION})</p>
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
              Works on Chrome, Brave, Edge &amp; Arc · 100% Free
            </p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-shrink-0">
          <a
            href={EXTENSION_ZIP_URL}
            download
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-colors shadow-sm"
          >
            <Download className="w-4 h-4" />
            Download v{EXTENSION_VERSION} (.zip)
          </a>
          <a
            href={CHROME_STORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-semibold text-blue-700 dark:text-blue-300 bg-white dark:bg-gray-900 border border-blue-200 dark:border-blue-800 hover:bg-blue-50 transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
            Chrome Store
          </a>
        </div>
      </div>

      {/* 3 Simple Steps — Zero Technical Jargon */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6 mb-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          How It Works (Takes 10 Seconds)
        </h2>
        <ol className="space-y-3">
          {SIMPLE_STEPS.map((step, i) => (
            <li key={i} className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-50 dark:bg-blue-900 text-blue-700 dark:text-blue-300 text-xs font-bold flex items-center justify-center">
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Features */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-6 mb-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-5">What you get</h2>
        <ul className="space-y-4">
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

      {/* Tucked-away Early-Access Zip for Admin / Store Publishing */}
      <details className="text-xs text-gray-400 dark:text-gray-500 border-t border-gray-100 dark:border-gray-800 pt-4">
        <summary className="cursor-pointer hover:text-gray-600 dark:hover:text-gray-300 font-medium select-none">
          Can&apos;t access Chrome Web Store on corporate Wi-Fi? Download offline package (v{EXTENSION_VERSION})
        </summary>
        <div className="mt-3 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-3">
          <span className="text-gray-600 dark:text-gray-300">
            Latest Autopilot package (<code className="font-mono">v{EXTENSION_VERSION}</code>) for offline / team preview:
          </span>
          <a
            href={EXTENSION_ZIP_URL}
            download
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 font-semibold hover:bg-gray-100"
          >
            <Download className="w-3.5 h-3.5 text-blue-600" />
            Download v{EXTENSION_VERSION} (.zip)
          </a>
        </div>
      </details>
    </div>
  )
}
