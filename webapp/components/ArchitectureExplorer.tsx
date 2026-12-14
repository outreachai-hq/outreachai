'use client'

import { useState } from 'react'
import { Check, Code2, Copy, ExternalLink, FileCode2, Layers, Terminal } from 'lucide-react'
import { ARCHITECTURE_LAYERS, GITHUB_REPO_URL } from '@/lib/engineeringBlog'

const QUICKSTART_CMD = `git clone https://github.com/outreachai-hq/outreachai.git
cd outreachai && docker compose up -d db redis
cd webapp && cp .env.example .env.local && npm install
npm run db:migrate:prod && npm run dev
# Optional 24/7 native WhatsApp socket worker:
npm run worker:whatsapp`

export default function ArchitectureExplorer() {
  const [activeId, setActiveId] = useState<string>(ARCHITECTURE_LAYERS[0].id)
  const [copiedCode, setCopiedCode] = useState(false)
  const [copiedQuickstart, setCopiedQuickstart] = useState(false)

  const activeLayer =
    ARCHITECTURE_LAYERS.find((l) => l.id === activeId) ?? ARCHITECTURE_LAYERS[0]

  function copySnippet(text: string, kind: 'code' | 'quickstart') {
    void navigator.clipboard?.writeText(text)
    if (kind === 'code') {
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 1800)
    } else {
      setCopiedQuickstart(true)
      setTimeout(() => setCopiedQuickstart(false), 1800)
    }
  }

  return (
    <div className="space-y-8">
      {/* Interactive 5-Layer System Stack */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Clickable Stack Layers */}
        <div className="lg:col-span-5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-blue-600 mb-3">
            <Layers className="w-4 h-4" />
            Interactive 5-Layer System Stack (Click to Inspect)
          </div>
          {ARCHITECTURE_LAYERS.map((layer) => {
            const isSelected = layer.id === activeLayer.id
            return (
              <button
                key={layer.id}
                type="button"
                onClick={() => setActiveId(layer.id)}
                className={`w-full text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50/90 text-gray-950 border-blue-600 shadow-md ring-2 ring-blue-500/20'
                    : 'bg-white text-gray-900 border-gray-200 hover:border-blue-300 hover:bg-gray-50/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded ${
                      isSelected ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'
                    }`}
                  >
                    LAYER {layer.step}
                  </span>
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                      isSelected ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-700'
                    }`}
                  >
                    {layer.badge}
                  </span>
                </div>
                <div className="text-sm sm:text-base font-extrabold mt-1 text-gray-950">{layer.name}</div>
                <div className="text-xs mt-1 leading-relaxed text-gray-600">
                  {layer.tagline}
                </div>
              </button>
            )
          })}
        </div>

        {/* Right: Deep-Dive Inspector Card */}
        <div className="lg:col-span-7 rounded-2xl border border-gray-800 bg-gray-950 text-gray-100 p-5 sm:p-6 shadow-2xl space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-mono text-blue-400 mb-1">
                <Code2 className="w-3.5 h-3.5" />
                LAYER {activeLayer.step} · {activeLayer.badge}
              </div>
              <h3 className="text-lg sm:text-xl font-extrabold text-white">{activeLayer.name}</h3>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeLayer.metrics.map((m) => (
                <div
                  key={m.label}
                  className="rounded-xl bg-white/5 border border-white/10 px-3 py-1.5 text-center"
                >
                  <div className="text-sm font-extrabold text-white font-mono">{m.value}</div>
                  <div className="text-[10px] text-gray-400">{m.label}</div>
                </div>
              ))}
            </div>
          </div>

          <p className="text-sm text-gray-300 leading-relaxed">{activeLayer.description}</p>

          {/* Direct Source Links in GitHub Repo */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
              Explore Source Files in Repository
            </div>
            <div className="flex flex-wrap gap-2">
              {activeLayer.sourceFiles.map((f) => (
                <a
                  key={f.path}
                  href={`${GITHUB_REPO_URL}/blob/main/${f.path}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono text-blue-300 transition-colors"
                >
                  <FileCode2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate max-w-[240px]">{f.label}</span>
                  <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                </a>
              ))}
            </div>
          </div>

          {/* Code Snippet */}
          <div className="rounded-xl border border-white/10 bg-black/70 overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-white/5 border-b border-white/10">
              <span className="text-[11px] font-mono text-gray-300 truncate">
                {activeLayer.codeTitle}
              </span>
              <button
                type="button"
                onClick={() => copySnippet(activeLayer.codeSnippet, 'code')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold text-gray-300 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="p-4 text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
              <code>{activeLayer.codeSnippet}</code>
            </pre>
          </div>
        </div>
      </div>

      {/* 5-Minute Local Contributor Quickstart Terminal */}
      <div className="rounded-2xl border border-gray-800 bg-gradient-to-br from-gray-950 via-slate-900 to-gray-950 p-5 sm:p-6 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            <span className="text-sm font-extrabold">
              Boot the Entire Stack Locally in Under 5 Minutes
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              Apache-2.0
            </span>
          </div>
          <button
            type="button"
            onClick={() => copySnippet(QUICKSTART_CMD, 'quickstart')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 border border-white/15 cursor-pointer"
          >
            {copiedQuickstart ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Copied Commands
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Copy Quickstart
              </>
            )}
          </button>
        </div>
        <pre className="rounded-xl bg-black/70 border border-white/10 p-4 text-xs font-mono text-gray-200 overflow-x-auto leading-relaxed">
          <code>{QUICKSTART_CMD}</code>
        </pre>
      </div>
    </div>
  )
}
