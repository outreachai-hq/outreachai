export const GITHUB_REPO_URL = 'https://github.com/outreachai-hq/outreachai'

export interface ArchitectureLayer {
  id: string
  step: string
  name: string
  tagline: string
  badge: string
  colorClass: string
  metrics: Array<{ label: string; value: string }>
  description: string
  sourceFiles: Array<{ label: string; path: string }>
  codeLanguage: string
  codeTitle: string
  codeSnippet: string
}

export interface OpenSourceTrack {
  title: string
  difficulty: 'Good First Issue' | 'Intermediate' | 'Systems & AI'
  area: string
  summary: string
  entrypointPath: string
  skills: string[]
}

export interface EngineeringPostSection {
  heading: string
  paragraphs: string[]
  bullets?: string[]
  diagram?: string
  codeTitle?: string
  codeSnippet?: string
  callout?: {
    title: string
    body: string
  }
}

export interface EngineeringPost {
  slug: string
  title: string
  subtitle: string
  publishedAt: string
  readTime: string
  category:
    | 'Distributed Systems'
    | 'AI Agents & Billing'
    | 'Developer Protocols'
    | 'Database Engineering'
    | 'Search & ICP Ranking'
  tags: string[]
  author: string
  authorRole: string
  interactiveWidget?: 'icp-playground'
  keyTakeaways: string[]
  sections: EngineeringPostSection[]
  relatedFiles: Array<{ label: string; path: string }>
}

export const ARCHITECTURE_LAYERS: ArchitectureLayer[] = [
  {
    id: 'edge-web',
    step: '01',
    name: 'Stateless Next.js 16 Edge & API Plane',
    tagline: '208 routes · App Router · Zero-key Judge Sandbox + NextAuth v5',
    badge: 'Vercel Serverless (bom1)',
    colorClass: 'from-blue-500 to-indigo-600',
    metrics: [
      { label: 'App & API Routes', value: '208' },
      { label: 'Cold-Start Target', value: '<280ms' },
      { label: 'External Proxies', value: '0' },
    ],
    description:
      'Every UI surface (/whatsapp, /booked, /sequences, /workflows, /inbox, /meet/[slug]) and REST/SSE route runs on Next.js 16 (React 19 + Turbopack). Stateless Lambdas never hold long-lived TCP state directly when a dedicated worker is online — instead delegating stateful socket work over our Neon PostgreSQL Command Bus.',
    sourceFiles: [
      { label: 'app/api/v2/wa/[[...slug]]/route.ts', path: 'webapp/app/api/v2/wa/[[...slug]]/route.ts' },
      { label: 'app/whatsapp/page.tsx', path: 'webapp/app/whatsapp/page.tsx' },
      { label: 'app/booked/page.tsx', path: 'webapp/app/booked/page.tsx' },
    ],
    codeLanguage: 'ts',
    codeTitle: 'Smart 2-Tier Delivery Waterfall (webapp/lib/whatsapp/sendHelper.ts)',
    codeSnippet: `export async function sendWhatsAppSmart(opts: SmartSendOpts): Promise<SmartWhatsAppResult> {
  // Tier 1: Connected Baileys socket (in-process OR delegated via Neon PG Worker Bus)
  try {
    const res = opts.mediaUrl
      ? await sessionService.sendMedia(phone, chatId, opts.mediaType ?? 'document', opts.mediaUrl, opts.message, opts.mediaFilename, org.id)
      : await sessionService.sendMessage(phone, chatId, opts.message, org.id)
    return { ok: true, mode: 'baileys_embedded', messageId: res.message_id, chatId, cleanPhone }
  } catch (err) {
    // Tier 2: Zero-setup 1-Click WhatsApp Web (wa.me) fallback + Media Vault link
    return {
      ok: false,
      fallbackMode: 'wa_me',
      waMeUrl: buildWaMeUrl(cleanPhone, opts.message, opts),
      cleanPhone,
      chatId,
      reason: err instanceof Error ? err.message : 'Serverless fallback active',
    }
  }
}`,
  },
  {
    id: 'pg-bus',
    step: '02',
    name: 'Neon PostgreSQL Command Bus & Media Vault',
    tagline: '48 idempotent migrations · 27 wa_* tables · PG LISTEN/NOTIFY RPC',
    badge: 'PostgreSQL 16 + Prisma 6',
    colorClass: 'from-emerald-500 to-teal-600',
    metrics: [
      { label: 'Migrations', value: '48' },
      { label: 'WhatsApp Tables', value: '27' },
      { label: 'Vault Object Cap', value: '4 MB' },
    ],
    description:
      'Instead of forcing contributors to provision Redis, Kafka, S3, and public webhook tunnels just to run locally, PostgreSQL acts as our unified transactional backbone: encrypted Signal keys (wa_auth_states), sub-second worker RPC (wa_worker_commands + pg_notify), single-leader socket leases, and capability-token binary media storage (wa_media_assets).',
    sourceFiles: [
      { label: 'lib/whatsapp/workerBus.ts', path: 'webapp/lib/whatsapp/workerBus.ts' },
      { label: 'lib/whatsapp/mediaVault.ts', path: 'webapp/lib/whatsapp/mediaVault.ts' },
      { label: 'prisma/schema.prisma', path: 'webapp/prisma/schema.prisma' },
    ],
    codeLanguage: 'ts',
    codeTitle: 'Single-Leader 440 Socket Lease Lock (webapp/lib/whatsapp/workerBus.ts)',
    codeSnippet: `export async function acquirePhoneSocketLease(
  phoneId: string,
  ownerId: string,
  ttlMs = 35_000,
): Promise<boolean> {
  const now = new Date()
  const updated = await prisma.wa_phone.updateMany({
    where: {
      phoneId,
      OR: [
        { leaseOwnerId: null },
        { leaseOwnerId: ownerId },
        { leaseExpiresAt: { lte: now } },
      ],
    },
    data: {
      leaseOwnerId: ownerId,
      leaseExpiresAt: new Date(now.getTime() + ttlMs),
    },
  })
  return updated.count > 0 // Prevents Baileys 440 connectionReplaced!
}`,
  },
  {
    id: 'baileys-worker',
    step: '03',
    name: '24/7 Native Baileys WebSocket & Drip Worker',
    tagline: 'Multi-device QR & 8-digit pairing · Anti-ban jitter · Voice-note STT',
    badge: 'Node 22 + @whiskeysockets/baileys',
    colorClass: 'from-green-500 to-emerald-600',
    metrics: [
      { label: 'Heartbeat Lease', value: '10s / 35s' },
      { label: 'Anti-Ban Jitter', value: '20–45s' },
      { label: 'Inbound STT', value: 'Whisper + Gemini' },
    ],
    description:
      'A lightweight standalone daemon (npm run worker:whatsapp / Dockerfile.worker) holds persistent Noise-protocol WebSockets to WhatsApp, downloads inbound PDFs/images/PTT voice notes into the Media Vault, auto-transcribes spoken prospect replies, and drips scheduled reminders (24h & 15m) with human jitter.',
    sourceFiles: [
      { label: 'scripts/whatsapp-worker.ts', path: 'webapp/scripts/whatsapp-worker.ts' },
      { label: 'lib/whatsapp/sessionService.ts', path: 'webapp/lib/whatsapp/sessionService.ts' },
      { label: 'lib/whatsapp/postgresAuthState.ts', path: 'webapp/lib/whatsapp/postgresAuthState.ts' },
    ],
    codeLanguage: 'ts',
    codeTitle: 'Inbound Voice-Note Capture & Transcription (webapp/lib/whatsapp/sessionService.ts)',
    codeSnippet: `const dlBuf = await downloadMediaMessage(msg, 'buffer', {})
const isVoice = mtype === 'audioMessage'
const transcript = isVoice ? await transcribeInboundVoiceNote(dlBuf, mime) : null
const stored = await storeMediaAsset({
  orgId: session.orgId,
  direction: 'inbound',
  mediaType: rawMedia?.ptt ? 'ptt' : record.message_type,
  buffer: dlBuf,
  mimeType: mime,
  transcript,
})
record.media_path = stored.publicUrl
if (isVoice && transcript) record.body = transcript // Feeds AI Reply Classifier!`,
  },
  {
    id: 'booked-fsm',
    step: '04',
    name: 'Booked AI Sales Agent FSM & Outcome Metering',
    tagline: 'Deterministic state machine · PII Contact Escrow · Stripe Billing v2',
    badge: 'Autonomous Revenue Loop',
    colorClass: 'from-violet-500 to-purple-600',
    metrics: [
      { label: 'Lead Research', value: '$0.05' },
      { label: 'Positive Reply', value: '$2.00' },
      { label: 'Verified Meeting', value: '$25.00' },
    ],
    description:
      'Booked replaces seat subscriptions with verifiable outcomes. Each prospect progresses through a strict finite-state machine (research -> draft -> send -> waiting_reply -> booking -> meeting_verified), backed by cryptographic PII Contact Escrow and idempotent Stripe Billing meter events.',
    sourceFiles: [
      { label: 'lib/booked/whatsappReplyHandler.ts', path: 'webapp/lib/booked/whatsappReplyHandler.ts' },
      { label: 'lib/booked/machine.ts', path: 'webapp/lib/booked/machine.ts' },
      { label: 'lib/booked/runner.ts', path: 'webapp/lib/booked/runner.ts' },
    ],
    codeLanguage: 'ts',
    codeTitle: 'Inbound Reply -> Intent Classification -> $2.00 Stripe Meter',
    codeSnippet: `// 1. Fast regex guardrails for STOP opt-outs & meeting CONFIRM / RESCHEDULE
if (STOP_RE.test(text)) return suppressAndOptOut(userId, digits)
if (CONFIRM_RE.test(text)) return confirmUpcomingBooking(userId, tail10)

// 2. LLM + heuristic intent classification -> transition AgentRun & meter $2.00
const { label } = await classifyInboundReply(text)
if (label === 'interested') {
  await applyTransition({
    runId: matchedRun.id,
    event: { type: 'REPLY_CLASSIFIED', label: 'interested' }, // Fires Stripe meter!
  })
}`,
  },
  {
    id: 'mcp-ext',
    step: '05',
    name: 'MCP JSON-RPC Server & MV3 Chrome Extension',
    tagline: 'Claude / Cursor native tools · 1-Click LinkedIn-to-WhatsApp bridge',
    badge: 'JSON-RPC 2.0 + Chrome MV3',
    colorClass: 'from-amber-500 to-orange-600',
    metrics: [
      { label: 'WhatsApp MCP Tools', value: '4' },
      { label: 'Workflow Triggers', value: '15+' },
      { label: 'Extension Setup', value: '1-Click OAuth' },
    ],
    description:
      'Developers can drive the entire OutreachAI engine from Claude Desktop, Cursor, or custom agent harnesses via /api/mcp (JSON-RPC 2.0), while our Manifest V3 Chrome Extension captures LinkedIn profiles and dispatches 1-click WhatsApp + DM sequences without API keys.',
    sourceFiles: [
      { label: 'app/api/mcp/route.ts', path: 'webapp/app/api/mcp/route.ts' },
      { label: 'lib/mcp/tools/whatsapp.ts', path: 'webapp/lib/mcp/tools/whatsapp.ts' },
      { label: 'extension/popup.html', path: 'extension/popup.html' },
    ],
    codeLanguage: 'json',
    codeTitle: 'Invoke OutreachAI WhatsApp Tools via Model Context Protocol (/api/mcp)',
    codeSnippet: `{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "send_whatsapp_message",
    "arguments": {
      "toPhone": "+919876543210",
      "message": "Hi Vikram! Sharing our architecture deck ahead of Tuesday."
    }
  }
}`,
  },
]

export const OPEN_SOURCE_TRACKS: OpenSourceTrack[] = [
  {
    title: 'Buying-Committee Multi-Threading Graph (Champion -> CFO)',
    difficulty: 'Systems & AI',
    area: 'Booked AI AE Engine',
    summary:
      'Expand 1-to-1 AgentRuns into account-level stakeholder graphs that auto-discover Economic Buyers (CFO / VP Finance) and issue split-settled Stripe Quotes.',
    entrypointPath: 'webapp/lib/booked/runner.ts',
    skills: ['TypeScript', 'Prisma', 'Stripe Connect', 'State Machines'],
  },
  {
    title: 'Real-Time PG LISTEN/NOTIFY Push Cursor for Worker Bus',
    difficulty: 'Intermediate',
    area: 'Distributed Systems',
    summary:
      'Pair our 1s indexed command-bus poller with a dedicated non-pooled pg.Client LISTEN socket for sub-50ms command wakeup on long-lived Postgres connections.',
    entrypointPath: 'webapp/scripts/whatsapp-worker.ts',
    skills: ['PostgreSQL', 'Node.js', 'Concurrency'],
  },
  {
    title: 'Pluggable S3 / Cloudflare R2 Adapter for >4 MB Video Vault',
    difficulty: 'Good First Issue',
    area: 'Storage & Media',
    summary:
      'Add an optional storage driver interface behind mediaVault.ts so self-hosters can offload 50 MB MP4 product demos to R2/S3 while keeping zero-config PG as default.',
    entrypointPath: 'webapp/lib/whatsapp/mediaVault.ts',
    skills: ['TypeScript', 'S3 Presigned URLs', 'Vitest'],
  },
  {
    title: 'New MCP Tools: CRM Pipeline Analytics & Sequence A/B Winner',
    difficulty: 'Good First Issue',
    area: 'Model Context Protocol',
    summary:
      'Expose deal velocity metrics and sequence variant performance as typed JSON-RPC tools in /api/mcp for Claude Code and Cursor workflows.',
    entrypointPath: 'webapp/lib/mcp/tools/whatsapp.ts',
    skills: ['MCP', 'JSON Schema', 'Next.js Route Handlers'],
  },
  {
    title: 'Multi-Channel Sequence Step Escalation (Email -> LinkedIn -> WhatsApp)',
    difficulty: 'Intermediate',
    area: 'Sequence Engine',
    summary:
      'Add conditional branching in sequenceRunner.ts: if Email #1 is opened >=2x with no reply after 48h, trigger an automated WhatsApp voice/text nudge.',
    entrypointPath: 'webapp/lib/sequenceRunner.ts',
    skills: ['TypeScript', 'Workflows', 'Playwright E2E'],
  },
  {
    title: 'Interactive Mermaid / OpenTelemetry Trace Viewer for AgentRuns',
    difficulty: 'Good First Issue',
    area: 'Frontend & Observability',
    summary:
      'Render live state-transition timelines, LLM token latencies, and webhook HMAC delivery traces inside BookedRunDrawer.tsx.',
    entrypointPath: 'webapp/components/booked/BookedRunDrawer.tsx',
    skills: ['React 19', 'Tailwind CSS', 'Observability'],
  },
]

export const ENGINEERING_POSTS: EngineeringPost[] = [
  {
    slug: 'how-icp-discovery-and-scoring-works',
    title:
      'How Our ICP Engine Works: Query Sharding, Deterministic 100-Point Scoring & Zero-Cost OSINT Enrichment',
    subtitle:
      'Inside OutreachAI’s prospect discovery pipeline: breaking neural search 100-result ceilings with city/synonym sharding, scoring candidates in <0.05ms across 7 additive signals, and resolving verified work emails & WhatsApp numbers without paid data brokers.',
    publishedAt: 'December 14, 2026',
    readTime: '10 min read',
    category: 'Search & ICP Ranking',
    tags: ['ICP Scoring', 'Search Sharding', 'OSINT Enrichment', 'DNS/MX', 'TypeScript'],
    author: 'OutreachAI Core Engineering',
    authorRole: 'Search, Ranking & Enrichment Systems',
    interactiveWidget: 'icp-playground',
    keyTakeaways: [
      'Neural web search APIs (like Exa MCP) cap single queries at 100 results with no pagination cursor — so buildQueryShards() fans out across metro cities, executive title synonyms, and company-stage angles while keeping the scoring ICP untouched.',
      'Instead of burning LLM tokens and 3s/lead latency to guess arbitrary fit numbers, scoreLeadAgainstICP() computes an explainable 7-factor 0–100 score in <0.05ms (Hot >= 70, Warm 40–69, Cold < 40).',
      'Canonical URL folding (in.linkedin.com -> www.linkedin.com) and UTF-16 lone-surrogate sanitization prevent silent duplicate outreach and PostgreSQL hex-escape crashes.',
      'Only prospects clearing minScore (default 55) enter the 5-stage freeEnrichment.ts waterfall (LinkedIn -> Website SSRF-safe scrape -> Web OSINT -> DNS MX -> SMTP check).',
    ],
    relatedFiles: [
      { label: 'webapp/lib/linkedinScoring.ts', path: 'webapp/lib/linkedinScoring.ts' },
      { label: 'webapp/lib/prospectShards.ts', path: 'webapp/lib/prospectShards.ts' },
      { label: 'webapp/lib/freeEnrichment.ts', path: 'webapp/lib/freeEnrichment.ts' },
      { label: 'webapp/app/api/booked/preview-icp/route.ts', path: 'webapp/app/api/booked/preview-icp/route.ts' },
    ],
    sections: [
      {
        heading: '1. Breaking the 100-Result Search Ceiling with Orthogonal Query Sharding',
        paragraphs: [
          'When a user configures an Ideal Customer Profile (ICP) — say Target Role: "CTO", Target Region: "India", Keywords: ["AI", "SaaS", "FinTech"] — a single neural search call hits a hard ceiling of 100 results with zero offset or cursor pagination. Running the identical query tomorrow returns the exact same 100 profiles.',
          'To scale autonomous discovery to hundreds of net-new decision-makers per campaign, webapp/lib/prospectShards.ts expands a single ICP into up to 30 orthogonal search shards ordered by non-overlapping recall: first metro cities inside the region (Bengaluru, Mumbai, Delhi NCR, Hyderabad, Pune…), then executive title synonyms (Chief Technology Officer, VP Engineering, Head of Engineering, Technical Co-founder), and finally stage modifiers (Series A, B2B, SaaS, bootstrapped).',
          'Crucially, shard hints are appended strictly to the outbound search query — never to the ICPConfig passed into the scorer. A candidate surfaced via the "Bengaluru" or "VP Engineering" shard is still evaluated fairly against the user’s original ICP.',
        ],
        diagram: `User ICP: { role: "CTO", region: "India", keywords: ["AI", "SaaS"], minScore: 55 }
       │
       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Stage 1: buildQueryShards() Fan-Out (lib/prospectShards.ts)                │
│  Shard 0: "CTO India AI SaaS" (Base)                                       │
│  Shard 1..14: + "Bengaluru" | "Mumbai" | "Delhi NCR" | "Hyderabad" ...     │
│  Shard 15..19: + "Chief Technology Officer" | "VP Engineering" ...         │
│  Shard 20..25: + "Series A" | "B2B" | "startup"                            │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Raw snippets & profile URLs
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Stage 2: Canonical URL Dedup & UTF-16 Sanitizer                            │
│  • normalizeProfileUrl(): folds in.linkedin.com -> www.linkedin.com        │
│  • cleanProspectText(): strips NUL bytes & unpaired UTF-16 surrogates      │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Clean LeadProfile
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Stage 3: Deterministic 7-Factor Scorer (lib/linkedinScoring.ts, <0.05ms)   │
│  Title(25) + Keywords(20) + Region(15) + Depth(10) + Quality(10)           │
│  + Connection(10) + Recency(10) = 0..100  ──► Gate: score >= minScore (55) │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Qualified Leads Only (Warm / Hot)
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ Stage 4: 5-Stage Zero-Cost OSINT & DNS/MX Enrichment (freeEnrichment.ts)   │
│  Profile Bio -> Company Site Scrape -> Web OSINT -> DNS MX -> SMTP Verify  │
└────────────────────────────────────────────────────────────────────────────┘`,
      },
      {
        heading: '2. Why Deterministic 7-Factor Math Beats LLM-Only Lead Scoring',
        paragraphs: [
          'A tempting trap in AI agent engineering is piping 500 raw search snippets into an LLM with "Rate this prospect from 0 to 100." In practice, LLM-only scoring adds seconds of latency per prospect, wastes token budget on obvious mismatches, drifts across model snapshots, and produces opaque numbers users cannot debug.',
          'OutreachAI separates deterministic ranking from generative copywriting. scoreLeadAgainstICP() in webapp/lib/linkedinScoring.ts evaluates seven bounded, additive signals totaling exactly 100 points — reserving LLMs strictly for prospects who already cleared the qualification gate:',
        ],
        bullets: [
          'Title & Seniority Match (0–25 pts): Exact role substring match awards the full 25 points; partial word overlap scales up to 20 points plus a +5 C-level / VP / Founder seniority bonus.',
          'Keywords Coverage (0–20 pts): Ratio of target ICP keywords found across headline, about bio, search snippet, and skill tags × 20 (neutral 10 pts if no keywords are specified).',
          'Region & Metro Expansion (0–15 pts): Matches country names, comma-separated multi-regions, and built-in metro alias maps (e.g. "India" automatically credits Bengaluru, Mumbai, Hyderabad, Pune, Delhi NCR; "US" credits SF, NYC, Austin, Seattle, Boston).',
          'Career Depth / Company Tenure (0–10 pts): 3+ experience entries = 10 pts, 1–2 entries = 7 pts, unknown = neutral 5 pts.',
          'Profile Completeness (0–10 pts): Headline (+3), About section (+3), Experience list (+2), and Skills (+2).',
          'Connection Proximity (0–10 pts): 1st-degree (10 pts), 2nd-degree (7 pts), 3rd-degree / cold (3 pts).',
          'Activity Recency (0–10 pts): Detects current-year activity markers (2026, 2025, "this week", "recently") in snippets for +10 pts vs 5 pts baseline.',
        ],
        codeTitle: '7-Factor Additive ICP Scorer (webapp/lib/linkedinScoring.ts)',
        codeSnippet: `export function scoreLeadAgainstICP(lead: LeadProfile, icp: ICPConfig): ScoringResult {
  const breakdown = {
    titleMatch: scoreTitleMatch(lead.headline, icp.targetRole),       // 0..25
    regionMatch: scoreRegionMatch(lead.location, icp.targetRegion),   // 0..15
    keywordsMatch: scoreKeywordsMatch(lead, icp.targetKeywords),      // 0..20
    companySize: scoreCompanySize(lead.experience),                   // 0..10
    profileQuality: scoreProfileQuality(lead),                        // 0..10
    connection: scoreConnection(lead.connection),                     // 0..10
    recency: scoreRecency(lead.snippet),                              // 0..10
  }
  const totalScore = Object.values(breakdown).reduce((sum, v) => sum + v, 0)
  const tier = totalScore >= 70 ? 'hot' : totalScore >= 40 ? 'warm' : 'cold'
  return { totalScore, breakdown, tier }
}`,
      },
      {
        heading: '3. Production Edge Cases: Subdomain Dedup & UTF-16 Surrogate Safety',
        paragraphs: [
          'Real-world web snippets are messy. LinkedIn serves regional hostnames like in.linkedin.com, uk.linkedin.com, and de.linkedin.com alongside tracking query strings (?trk=public_profile). Without canonicalization, the same CTO gets enrolled twice from two different shards. normalizeProfileUrl() folds all country subdomains to https://www.linkedin.com/in/<slug> before checking PostgreSQL.',
          'Even subtler: naive string slicing (.slice(0, 240)) on headlines containing emojis splits 4-byte UTF-16 surrogate pairs in half, leaving a lone high surrogate ([\\uD800-\\uDBFF]). PostgreSQL’s JSONB/UTF-8 parser rejects the entire batch INSERT with "unexpected end of hex escape". cleanProspectText() strips NUL bytes and lone surrogates first, then truncates by Unicode code point via Array.from(text).',
        ],
      },
      {
        heading: '4. Post-ICP Waterfall: Zero-Cost OSINT, SSRF Guards & DNS/MX Verification',
        paragraphs: [
          'Once a candidate clears minScore (default 55) in /api/booked/preview-icp or the autonomous Booked runner (lib/booked/runner.ts using PostgreSQL FOR UPDATE SKIP LOCKED), OutreachAI triggers enrichLeadFree() in webapp/lib/freeEnrichment.ts.',
          'Rather than requiring expensive per-seat data broker keys, enrichLeadFree() cascades through five deterministic stages: (1) public profile bio extraction, (2) SSRF-guarded company website contact/about scraping (isSafePublicUrl blocks RFC1918/loopback/metadata IPs), (3) targeted OSINT search, (4) Cloudflare/Google DNS MX resolution (1.1.1.1 / 8.8.8.8), and (5) role-alias filtering (rejecting noreply@, legal@, sentry.io, and dummy phone numbers like 9876543210) paired with deep-email-validator verification.',
        ],
        callout: {
          title: 'Open-Source Contribution Idea: Hybrid Vector Reranker',
          body: 'Want to combine our fast 0.05ms lexical scorer with optional pgvector cosine similarity for nuanced role titles (e.g. "Staff Infrastructure Architect" matching "VP Platform")? Jump into webapp/lib/linkedinScoring.ts and open a PR!',
        },
      },
    ],
  },
  {
    slug: 'serverless-whatsapp-baileys-postgres-command-bus',
    title:
      'Running Stateful WhatsApp WebSockets Across Stateless Vercel Lambdas Using a PostgreSQL Command Bus',
    subtitle:
      'How we eliminated external WhatsApp proxy gateways, solved Baileys 440 stream-replacement races with single-leader DB leases, and built a zero-S3 Media Vault with Whisper/Gemini voice-note transcription.',
    publishedAt: 'December 14, 2026',
    readTime: '9 min read',
    category: 'Distributed Systems',
    tags: ['WhatsApp', 'Baileys', 'PostgreSQL', 'Vercel Serverless', 'Distributed Locks'],
    author: 'OutreachAI Core Engineering',
    authorRole: 'Systems & Messaging Architecture',
    keyTakeaways: [
      'Vercel Lambdas freeze and spin down between HTTP requests, which kills Noise-protocol WhatsApp WebSockets and triggers 440 connectionReplaced kicks if two instances boot the same session.',
      'By storing encrypted Signal keys in PostgreSQL (wa_auth_states) and coordinating through a single-leader lease table (wa_worker_nodes + wa_phones.lease_owner_id), web Lambdas never fight the 24/7 worker.',
      'A zero-config PostgreSQL Media Vault (wa_media_assets, <= 4 MB) serves binary PDFs, images, and browser-recorded PTT voice notes via 144-bit capability URLs — with zero S3 buckets required.',
    ],
    relatedFiles: [
      { label: 'webapp/lib/whatsapp/workerBus.ts', path: 'webapp/lib/whatsapp/workerBus.ts' },
      { label: 'webapp/lib/whatsapp/sessionService.ts', path: 'webapp/lib/whatsapp/sessionService.ts' },
      { label: 'webapp/lib/whatsapp/mediaVault.ts', path: 'webapp/lib/whatsapp/mediaVault.ts' },
      { label: 'webapp/scripts/whatsapp-worker.ts', path: 'webapp/scripts/whatsapp-worker.ts' },
    ],
    sections: [
      {
        heading: 'The Serverless vs. Stateful WebSocket Mismatch',
        paragraphs: [
          'Most open-source sales tools punt on native WhatsApp automation by forcing self-hosters to pay for a third-party REST wrapper around WhatsApp Web. We wanted OutreachAI to own 100% of its messaging stack natively using @whiskeysockets/baileys — supporting multi-device QR linking, 8-digit pairing codes, anti-ban drip broadcasts, and inbound AI auto-replies out of the box.',
          'The catch? Our primary web application runs on stateless Vercel Serverless Functions, whereas WhatsApp Multi-Device requires a persistent encrypted WebSocket holding Signal pre-keys and Noise handshakes. Even worse, if a Vercel Lambda and a background container open a WebSocket with the same credentials simultaneously, WhatsApp immediately terminates the older socket with HTTP 440 (DisconnectReason.connectionReplaced), causing an infinite reconnect storm.',
        ],
        diagram: `┌──────────────────────────────┐        1. Enqueue RPC         ┌───────────────────────────────┐
│  Next.js 16 Serverless API   │ ────────────────────────────► │   Neon PostgreSQL Backbone    │
│  (/whatsapp, /booked, /mcp)  │                               │ • wa_worker_nodes (35s lease) │
│                              │ ◄──────────────────────────── │ • wa_worker_commands + NOTIFY │
│  Checks worker lease first:  │        4. Poll Result         │ • wa_auth_states (AES-256)    │
│  • Lease active -> PG Bus    │                               │ • wa_media_assets (<=4MB)     │
│  • No worker    -> wa.me URL │                               └──────────────┬────────────────┘
└──────────────────────────────┘                                              │ 2. Claim & Lease
                                                                              ▼
                                                               ┌───────────────────────────────┐
                                                               │  24/7 Baileys Worker Daemon   │
                                                               │  (npm run worker:whatsapp)    │
                                                               │ • Holds single WASocket/phone │
                                                               │ • Drips broadcasts (20-45s)   │
                                                               │ • Transcribes PTT voice notes │
                                                               └───────────────────────────────┘`,
      },
      {
        heading: 'Zero-Infra RPC: Shared Neon PostgreSQL Command Bus',
        paragraphs: [
          'To keep contributor onboarding effortless, we refused to require a public HTTPS tunnel, gRPC mesh, or mandatory Redis cluster between Vercel and the worker. Because both processes already share Neon PostgreSQL (DATABASE_URL + ENCRYPTION_KEY), we built a lightweight transactional command bus in wa_worker_commands.',
          'Every 10 seconds, scripts/whatsapp-worker.ts renews a 35-second lease in wa_worker_nodes and refreshes per-phone ownership in wa_phones.lease_owner_id. Whenever an HTTP request arrives on Vercel (create phone, request 8-digit pairing code, send text, or send media), sessionService checks getActiveWorkerStatus(). If a worker lease is live, Vercel never calls makeWASocket — it inserts a pending command row, fires SELECT pg_notify(\'wa_worker_cmd\', id), and awaits completion.',
        ],
        codeTitle: 'Atomic Command Claiming in webapp/scripts/whatsapp-worker.ts',
        codeSnippet: `for (const row of pendingCommands) {
  // Optimistic atomic claim — safe even during rolling container deploys
  const claimed = await prisma.wa_worker_command.updateMany({
    where: { id: row.id, status: 'pending' },
    data: { status: 'processing', workerId },
  })
  if (claimed.count === 0) continue

  const result = await executeSingleCommand(row) // start_session | send_text | send_media | ...
  await prisma.wa_worker_command.update({
    where: { id: row.id },
    data: { status: 'completed', result, completedAt: new Date() },
  })
}`,
      },
      {
        heading: 'Zero-S3 Media Vault & Inbound Voice-Note Transcription',
        paragraphs: [
          'High-converting WhatsApp outreach relies on PDF one-pagers and authentic green-mic PTT voice notes. Rather than forcing every open-source contributor to configure IAM policies and S3 CORS rules on day one, we built mediaVault.ts directly on PostgreSQL for assets up to 4 MB (matching serverless payload limits), with seamless external URL pass-through for larger videos.',
          'Each asset receives a 144-bit random access_token validated via crypto.timingSafeEqual at /api/v2/wa/media/:id/:token. When sending through the Baileys worker, resolveVaultBufferFromUrl reads the binary Buffer straight out of Postgres without an HTTP round-trip and sets { audio: buffer, ptt: true, mimetype: "audio/ogg; codecs=opus" }. When a prospect replies with a voice note, the worker downloads the decrypted media stream, runs Whisper or Gemini 2.0 Flash audio transcription, and pipes the spoken text straight into Unified Inbox and our Booked AI classifier.',
        ],
        callout: {
          title: 'Want to hack on this layer?',
          body: 'Check out Open-Source Track #3 to add an optional S3 / Cloudflare R2 driver behind mediaVault.ts for 50 MB product demo videos!',
        },
      },
    ],
  },
  {
    slug: 'outcome-based-ai-sales-agent-state-machine-stripe-meters',
    title:
      'Designing an Outcome-Priced AI Sales Agent: Finite-State Machines, Contact Escrow & Stripe Meters',
    subtitle:
      'Inside Booked: why we modeled autonomous B2B prospecting as an explicit state machine with cryptographic PII escrow and real-time Stripe Billing outcome events.',
    publishedAt: 'December 13, 2026',
    readTime: '8 min read',
    category: 'AI Agents & Billing',
    tags: ['AI Agents', 'State Machines', 'Stripe Billing', 'TypeScript', 'System Design'],
    author: 'OutreachAI Core Engineering',
    authorRole: 'Autonomous Agents & Monetization',
    keyTakeaways: [
      'Prompt-only agent loops hallucinate duplicate emails and double-bill customers; explicit database-persisted state transitions make every autonomous action auditable and idempotent.',
      'Outcome pricing ($0.05 research, $1.50 unlock, $2.00 positive reply, $25.00 verified meeting) requires Contact PII Escrow so leads cannot be scraped and contacted off-platform for free.',
      'Cross-channel replies (Email + WhatsApp text + transcribed WhatsApp voice notes) converge into a single classifier transition that fires Stripe Billing meters atomically.',
    ],
    relatedFiles: [
      { label: 'webapp/lib/booked/machine.ts', path: 'webapp/lib/booked/machine.ts' },
      { label: 'webapp/lib/booked/runner.ts', path: 'webapp/lib/booked/runner.ts' },
      { label: 'webapp/lib/booked/whatsappReplyHandler.ts', path: 'webapp/lib/booked/whatsappReplyHandler.ts' },
    ],
    sections: [
      {
        heading: 'Why Autonomous Sales Agents Need Strict Finite-State Machines',
        paragraphs: [
          'Early AI SDR prototypes fail in production because they let an LLM decide control flow inside an unconstrained while-loop. If a cron job retries or a webhook delivers twice, naive agents send embarrassingly repetitive follow-ups or charge a customer multiple times for the same reply.',
          'In OutreachAI\'s Booked engine (webapp/lib/booked/), LLMs only generate structured data (ICP scores, personalized copy, and reply intent labels), while deterministic TypeScript transitions govern state: research -> draft -> awaiting_approval -> send -> waiting_reply -> booking -> meeting_verified.',
        ],
        diagram: `[research] ──($0.05)──► [draft] ──► [send] ──► [waiting_reply]
                                                      │
                    ┌─────────────────────────────────┼─────────────────────────────────┐
                    ▼ (objection)                     ▼ (interested -> $2.00)           ▼ (STOP / unsub)
               [rebuttal]                         [booking]                        [opted_out]
                    │                                 │
                    └────────► [waiting_reply]        ▼ (calendar invite verified -> $25.00)
                                              [meeting_verified]`,
      },
      {
        heading: 'Preventing Lead Leakage with Contact PII Escrow',
        paragraphs: [
          'When you charge $0.05 to research a prospect instead of a $99/month seat fee, bad actors will try to export 1,000 enriched emails/phones for $50 and message them externally. We solved this with Contact PII Escrow: lead names, titles, and AI-drafted outreach previews are visible immediately, while raw email addresses and phone digits stay masked (m***@cloudledger.sg) until either the agent sends through OutreachAI\'s tracked rails or the user unlocks the contact ($1.50 meter).',
        ],
        bullets: [
          'Every transition writes an immutable AgentEvent audit log alongside an idempotent Outcome row.',
          'Inbound WhatsApp replies ("CONFIRM", "RESCHEDULE", or interested buying signals) link back to the active AgentRun by normalized E.164 suffix matching.',
          'No-show dispute handling refunds or credits outcomes transparently inside /booked.',
        ],
      },
    ],
  },
  {
    slug: 'model-context-protocol-mcp-server-and-mv3-extension',
    title:
      'Turning Multi-Channel Outreach Into Native MCP Tools + a Zero-Key MV3 Chrome Extension',
    subtitle:
      'How we exposed OutreachAI\'s database, enrichment, sequences, and WhatsApp engine over JSON-RPC 2.0 (/api/mcp) alongside a 1-click LinkedIn Chrome Extension.',
    publishedAt: 'December 12, 2026',
    readTime: '6 min read',
    category: 'Developer Protocols',
    tags: ['MCP', 'JSON-RPC', 'Chrome Extension', 'Claude', 'Cursor'],
    author: 'OutreachAI Core Engineering',
    authorRole: 'Developer Experience & Ecosystem',
    keyTakeaways: [
      'Developers increasingly live inside Claude Code, Cursor, and custom MCP clients — exposing /api/mcp turns OutreachAI into a programmable GTM operating system.',
      'Sharing core service functions between REST endpoints, Workflow actions, and MCP tool handlers guarantees identical validation, anti-ban caps, and Unified Inbox logging.',
      'Our Manifest V3 Chrome Extension links via 1-click browser session handoff — zero manual API keys required.',
    ],
    relatedFiles: [
      { label: 'webapp/app/api/mcp/route.ts', path: 'webapp/app/api/mcp/route.ts' },
      { label: 'webapp/lib/mcp/tools/whatsapp.ts', path: 'webapp/lib/mcp/tools/whatsapp.ts' },
      { label: 'extension/popup.js', path: 'extension/popup.js' },
    ],
    sections: [
      {
        heading: 'One Service Layer, Three Execution Surfaces',
        paragraphs: [
          'Every capability in OutreachAI follows a strict architectural rule: business logic lives in typed library services (lib/whatsapp/, lib/booked/, lib/workflowEngine.ts), never locked inside UI components. That allowed us to expose list_whatsapp_chats, search_whatsapp_messages, send_whatsapp_message, and schedule_whatsapp_followup to MCP clients in under 120 lines of glue code.',
          'On the browser side, extension/content.js extracts structured LinkedIn profile context in-page while popup.js talks to /api/extension/whatsapp with automatic CORS credential negotiation in middleware.ts — logging every 1-click LinkedIn-to-WhatsApp message straight into the Unified Inbox.',
        ],
      },
    ],
  },
  {
    slug: 'zero-downtime-idempotent-postgres-migrations-at-scale',
    title:
      '48 Migrations, Zero Downtime: Idempotent PostgreSQL Schema Evolution Across Neon & Docker',
    subtitle:
      'Why standard Prisma migrate deploy breaks on hybrid databases, and how our custom statement-level reconciler keeps CI, Vercel Production, and self-hosted Docker in lockstep.',
    publishedAt: 'December 11, 2026',
    readTime: '5 min read',
    category: 'Database Engineering',
    tags: ['PostgreSQL', 'Prisma', 'Migrations', 'CI/CD', 'DevOps'],
    author: 'OutreachAI Core Engineering',
    authorRole: 'Infrastructure & Data Platform',
    keyTakeaways: [
      'Fast-moving open-source repos often mix early prisma db push environments with formal migration histories, causing P3005 / 42P07 failures during automated deploys.',
      'scripts/migrate-prod.ts executes flat idempotent DDL statements one by one, safely ignoring PG duplicate-object codes (42P07, 42701, 42710) and recording SHA-256 checksums in _prisma_migrations.',
      'Contributors follow a simple 4-layer PR contract: Prisma migration + API route + UI surface + Vitest/Playwright verification.',
    ],
    relatedFiles: [
      { label: 'webapp/scripts/migrate-prod.ts', path: 'webapp/scripts/migrate-prod.ts' },
      { label: 'docker-compose.yml', path: 'docker-compose.yml' },
      { label: 'CONTRIBUTING.md', path: 'CONTRIBUTING.md' },
    ],
    sections: [
      {
        heading: 'Making Every Deploy Self-Healing',
        paragraphs: [
          'Nothing kills open-source contributor momentum faster than broken database migrations between local Docker Postgres and cloud Neon branches. By writing flat, semicolon-delimited idempotent SQL (CREATE TABLE IF NOT EXISTS, ALTER TABLE ... ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS) paired with scripts/migrate-prod.ts, re-running migrations against partially migrated databases is 100% deterministic and safe.',
        ],
        codeTitle: 'Idempotent Error-Code Reconciliation (webapp/scripts/migrate-prod.ts)',
        codeSnippet: `const ALREADY_EXISTS_CODES = new Set([
  '42P07', // relation already exists
  '42701', // column already exists
  '42P16', // duplicate constraint definition
  '42710', // duplicate index / constraint object
  '23505', // unique constraint already satisfied
])`,
      },
    ],
  },
]

export function getEngineeringPostBySlug(slug: string): EngineeringPost | undefined {
  return ENGINEERING_POSTS.find((p) => p.slug === slug)
}
