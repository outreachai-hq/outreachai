'use client'

import Link from 'next/link'
import { Download, ExternalLink, FileText, Play, Sparkles } from 'lucide-react'

const VIDEO_SUBTITLED = '/demo/Booked_Stripe_Hackathon_Demo_1080p.mp4'
const VIDEO_CLEAN = '/demo/Booked_Stripe_Hackathon_Demo_Clean_1080p.mp4'
const CAPTIONS_SRT = '/demo/Booked_Stripe_Hackathon_Captions.srt'

export default function DemoVideoPage() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-white/10 bg-slate-950/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center font-black text-white text-sm">
              in
            </div>
            <div>
              <span className="font-bold text-sm text-white">OutReachAI × Stripe</span>
              <span className="hidden sm:inline text-xs text-slate-400 ml-2">
                1080p Hackathon Walkthrough Video (With Voiceover)
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={VIDEO_SUBTITLED}
              download="Booked_Stripe_Hackathon_Demo_1080p.mp4"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
              Download 1080p MP4 (With Captions)
            </a>
            <Link
              href="/booked"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/15 transition"
            >
              Open Live App (/booked)
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/20 text-blue-300 border border-blue-400/30 mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              Full HD 1920×1080 · Soft English Voiceover · Original App UI
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
              OutReachAI &amp; Booked — Stripe Outcome-Based Billing Demo
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Click Play below to watch with audio directly in your browser, or click Download MP4 to save to your laptop for hackathon submission.
            </p>
          </div>
        </div>

        {/* Native HTML5 1080p Video Player */}
        <div className="rounded-2xl overflow-hidden border border-white/15 bg-black shadow-2xl">
          <video
            controls
            playsInline
            preload="metadata"
            className="w-full aspect-video bg-black"
            src={VIDEO_SUBTITLED}
          >
            Your browser does not support HTML5 video.
          </video>
        </div>

        {/* Download Options Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <a
            href={VIDEO_SUBTITLED}
            download="Booked_Stripe_Hackathon_Demo_1080p.mp4"
            className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 p-4 flex items-center justify-between gap-3 transition"
          >
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-1.5">
                <Play className="w-4 h-4 text-emerald-400" />
                1080p MP4 (With Captions)
              </div>
              <div className="text-xs text-slate-300 mt-0.5">
                Recommended for direct hackathon / Loom upload (11 MB)
              </div>
            </div>
            <Download className="w-5 h-5 text-emerald-400 shrink-0" />
          </a>

          <a
            href={VIDEO_CLEAN}
            download="Booked_Stripe_Hackathon_Demo_Clean_1080p.mp4"
            className="rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 p-4 flex items-center justify-between gap-3 transition"
          >
            <div>
              <div className="text-sm font-bold text-white">1080p MP4 (Clean · No Burned Text)</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Voiceover + screen only, ideal for YouTube CC (9.9 MB)
              </div>
            </div>
            <Download className="w-5 h-5 text-slate-300 shrink-0" />
          </a>

          <a
            href={CAPTIONS_SRT}
            download="Booked_Stripe_Hackathon_Captions.srt"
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
