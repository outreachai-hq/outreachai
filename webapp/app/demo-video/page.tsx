'use client'

import { useState } from 'react'
import { Download, ExternalLink, FileText, Play, Sparkles } from 'lucide-react'

const VIDEOS = {
  gamma: {
    label: 'Booked × Stripe Control Plane (booked-gamma.vercel.app/stripe-demo)',
    subtitled: '/demo/Booked_Gamma_Stripe_Demo_1080p.mp4',
    clean: '/demo/Booked_Gamma_Stripe_Demo_Clean_1080p.mp4',
    srt: '/demo/Booked_Gamma_Stripe_Captions.srt',
    downloadName: 'Booked_Stripe_Control_Plane_Demo_1080p.mp4',
    liveUrl: 'https://booked-gamma.vercel.app/stripe-demo',
    desc: 'Covers all 7 live Stripe stations: 4 graduated outcome meters (including $1.50 Contact Escrow anti-bypass), in-app Embedded Checkout with INR/USD Adaptive Pricing, Budget Cap Alerts + Off-Session Auto-Recharge, Payment Links + Quotes, 1-click Refunds, Test Clocks & MCP tools.',
  },
  fullapp: {
    label: 'OutReachAI End-to-End Flow (Leads → Booked Agent → Billing)',
    subtitled: '/demo/Booked_Stripe_Hackathon_Demo_1080p.mp4',
    clean: '/demo/Booked_Stripe_Hackathon_Demo_Clean_1080p.mp4',
    srt: '/demo/Booked_Stripe_Hackathon_Captions.srt',
    downloadName: 'OutReachAI_Stripe_Full_Flow_1080p.mp4',
    liveUrl: 'https://outreachai.in/booked',
    desc: 'Walks through Lead Discovery -> Lead Lists -> Booked AI Agent 1-Click Outreach -> Billing & Plans.',
  },
} as const

export default function DemoVideoPage() {
  const [selected, setSelected] = useState<'gamma' | 'fullapp'>('gamma')
  const v = VIDEOS[selected]

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-white/10 bg-slate-950/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center font-black text-white text-sm">
              B
            </div>
            <div>
              <span className="font-bold text-sm text-white">Booked × Stripe</span>
              <span className="hidden sm:inline text-xs text-slate-400 ml-2">
                1080p Hackathon Walkthrough Videos (Soft English Voiceover)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={v.subtitled}
              download={v.downloadName}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
              Download 1080p MP4
            </a>
            <a
              href={v.liveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition"
            >
              Open Live Console
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        {/* Video Selector Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelected('gamma')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
              selected === 'gamma'
                ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-md'
                : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
            }`}
          >
            1. Stripe Control Plane Demo (booked-gamma.vercel.app/stripe-demo)
          </button>
          <button
            type="button"
            onClick={() => setSelected('fullapp')}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold border transition cursor-pointer ${
              selected === 'fullapp'
                ? 'bg-blue-600 text-white border-blue-500 shadow-md'
                : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
            }`}
          >
            2. Full Product Flow (Leads → Booked → Billing)
          </button>
        </div>

        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/20 text-blue-300 border border-blue-400/30 mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            Full HD 1920×1080 · Soft English Female Voiceover
          </span>
          <h1 className="text-xl sm:text-3xl font-extrabold text-white">{v.label}</h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">{v.desc}</p>
        </div>

        {/* Native HTML5 1080p Video Player */}
        <div className="rounded-2xl overflow-hidden border border-white/15 bg-black shadow-2xl">
          <video
            key={v.subtitled}
            controls
            playsInline
            preload="metadata"
            className="w-full aspect-video bg-black"
            src={v.subtitled}
          >
            Your browser does not support HTML5 video.
          </video>
        </div>

        {/* Download Options Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <a
            href={v.subtitled}
            download={v.downloadName}
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 p-4 flex items-center justify-between gap-3 transition"
          >
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-1.5">
                <Play className="w-4 h-4 text-emerald-400" />
                1080p MP4 (With Captions)
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                Recommended for direct hackathon / Loom upload
              </div>
            </div>
            <Download className="w-5 h-5 text-emerald-400 shrink-0" />
          </a>

          <a
            href={v.clean}
            download={v.downloadName.replace('.mp4', '_Clean.mp4')}
            className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 p-4 flex items-center justify-between gap-3 transition"
          >
            <div>
              <div className="text-sm font-bold text-white">1080p MP4 (Clean · No Burned Text)</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Voiceover + screen only, ideal for YouTube CC
              </div>
            </div>
            <Download className="w-5 h-5 text-slate-300 shrink-0" />
          </a>

          <a
            href={v.srt}
            download={v.downloadName.replace('.mp4', '_Captions.srt')}
            className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 p-4 flex items-center justify-between gap-3 transition"
          >
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-indigo-300" />
                Subtitles File (.srt)
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Timed English captions for YouTube / Vimeo CC track
              </div>
            </div>
            <Download className="w-5 h-5 text-slate-300 shrink-0" />
          </a>
        </div>
      </main>
    </div>
  )
}
