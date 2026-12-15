import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { generateText } from '@/lib/ai'
import { ensureDemoUserProvisioned } from '@/lib/judgeSandbox'
import {
  ensureUserMeetingUrl,
  extractLinkedInProfileId,
  sanitizeLinkedInCompany,
} from '@/lib/linkedinAutoReply'
import { linkToCompany } from '@/lib/upsertCompany'

const GARBAGE_NAMES = new Set([
  'linkedin',
  'feed',
  'home',
  'messaging',
  'notifications',
  'my network',
  'jobs',
  'search',
  'profile',
  'member',
  'linkedin member',
])

function cleanPersonName(raw: string | null | undefined): string {
  if (!raw) return ''
  const stripped = raw
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*\|.*$/, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (stripped.length < 2 || stripped.length > 80) return ''
  if (GARBAGE_NAMES.has(stripped.toLowerCase())) return ''
  return stripped
}

function inferCompanyFromHeadline(headline: string): string {
  if (!headline) return ''
  const atMatch = headline.match(/\b(?:at|@)\s+([^|•·,\n]{2,60})/i)
  if (atMatch?.[1]) {
    return sanitizeLinkedInCompany(atMatch[1]) || ''
  }
  return ''
}

function humanizeSlug(slug: string): string {
  const cleaned = slug
    .replace(/-[0-9a-f]{5,}$/i, '')
    .replace(/\d+$/g, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  if (!cleaned) return ''
  return cleaned
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

function buildSmartFallbackMessage(opts: {
  firstName: string
  company: string
  headline: string
  offerBrief?: string | null
}): string {
  const first = opts.firstName || 'there'
  const shortRole = opts.headline
    ? opts.headline.split(/[|•·]/)[0].trim().slice(0, 65)
    : ''
  const offerSnippet = opts.offerBrief
    ? opts.offerBrief.split(/[.!\n]/)[0].trim().slice(0, 90)
    : ''

  if (opts.company && shortRole) {
    return offerSnippet
      ? `Hi ${first},\n\nSaw your work as ${shortRole} at ${opts.company}. We're working on ${offerSnippet.charAt(0).toLowerCase() + offerSnippet.slice(1)} — open to a quick 15-min chat this week to compare notes?`
      : `Hi ${first},\n\nLoved seeing your work as ${shortRole} at ${opts.company}. Would be great to connect and exchange quick ideas — open to a brief chat this week?`
  }

  if (opts.company) {
    return `Hi ${first},\n\nNoticed what you're driving at ${opts.company} and thought there could be strong overlap with what we're building. Open to a quick 15-min intro this week?`
  }

  if (shortRole) {
    return `Hi ${first},\n\nSaw your background in ${shortRole} and wanted to reach out directly. Open to connecting and sharing a quick idea that might be relevant to your roadmap?`
  }

  return `Hi ${first},\n\nCame across your profile and would love to connect — open to a quick conversation this week?`
}

/**
 * POST /api/extension/prospect-context
 *
 * 1. Resolves prospect details by merging live LinkedIn DOM scrape with OutreachAI's
 *    saved PostgreSQL records (`Lead`, `AgentRun`, `Contact`, `Conversation`) so
 *    previously fetched Company & Role/Headline are ALWAYS populated.
 * 2. Generates a complete, ready-to-send personalized LinkedIn message on the server
 *    (zero user API key required in the extension!).
 */
export async function POST(req: NextRequest) {
  let userId = await getUserId(req)
  if (!userId) {
    const demoUser = await ensureDemoUserProvisioned().catch(() => null)
    userId = demoUser?.id ?? null
  }
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const rawProfileId = typeof body.profileId === 'string' ? body.profileId.trim() : ''
  const rawLinkedinUrl = typeof body.linkedinUrl === 'string' ? body.linkedinUrl.trim() : ''
  const cleanSlug =
    extractLinkedInProfileId(rawLinkedinUrl || rawProfileId) ||
    rawProfileId.replace(/^\/+|\/+$/g, '').toLowerCase()

  const scrapedName = cleanPersonName(body.name)
  const scrapedHeadline = typeof body.headline === 'string' ? body.headline.trim().slice(0, 300) : ''
  const scrapedCompany = sanitizeLinkedInCompany(body.company) || ''
  const scrapedAbout = typeof body.about === 'string' ? body.about.trim().slice(0, 600) : ''
  const scrapedRecentPost =
    typeof body.recentPost === 'string' ? body.recentPost.trim().slice(0, 400) : ''
  const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
  const forceRegenerate = Boolean(body.forceRegenerate)

  // Look up existing Lead / LinkedInAction / Contact / Conversation / BookedAgent offer in parallel
  const [dbLead, pendingAction, dbContact, dbConv, activeAgent, meetingInfo] = await Promise.all([
    cleanSlug
      ? prisma.lead
          .findFirst({
            where: {
              leadList: { userId },
              linkedinUrl: { contains: cleanSlug, mode: 'insensitive' },
            },
            orderBy: { createdAt: 'desc' },
          })
          .catch(() => null)
      : Promise.resolve(null),
    cleanSlug
      ? prisma.linkedInAction
          .findFirst({
            where: {
              userId,
              profileId: { equals: cleanSlug, mode: 'insensitive' },
              status: { in: ['pending', 'picked_up'] },
            },
            orderBy: { createdAt: 'desc' },
          })
          .catch(() => null)
      : Promise.resolve(null),
    cleanSlug
      ? prisma.contact
          .findFirst({
            where: { userId, profileId: { equals: cleanSlug, mode: 'insensitive' } },
            orderBy: { sentAt: 'desc' },
          })
          .catch(() => null)
      : Promise.resolve(null),
    cleanSlug
      ? prisma.conversation
          .findFirst({
            where: {
              userId,
              channel: 'linkedin',
              linkedinProfileId: { equals: cleanSlug, mode: 'insensitive' },
            },
            include: {
              messages: {
                orderBy: { sentAt: 'desc' },
                take: 2,
                select: { body: true, direction: true, sentAt: true },
              },
            },
          })
          .catch(() => null)
      : Promise.resolve(null),
    prisma.bookedAgent
      .findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        select: { offerBrief: true, targetRole: true },
      })
      .catch(() => null),
    ensureUserMeetingUrl(userId, req.nextUrl?.origin).catch(() => null),
  ])

  const dbFullName = dbLead
    ? [dbLead.firstName, dbLead.lastName].filter(Boolean).join(' ').trim()
    : cleanPersonName(dbContact?.name)

  const resolvedName =
    scrapedName || dbFullName || (cleanSlug ? humanizeSlug(cleanSlug) : '')
  const firstName = resolvedName.split(/\s+/)[0] || 'there'
  const lastName = resolvedName.split(/\s+/).slice(1).join(' ')

  const expList = Array.isArray(dbLead?.linkedinExperience)
    ? (dbLead.linkedinExperience as Array<{ title?: string; company?: string }>)
    : []
  const expCompany = sanitizeLinkedInCompany(expList[0]?.company) || ''
  const expTitle = typeof expList[0]?.title === 'string' ? expList[0].title.trim() : ''

  const resolvedHeadline =
    scrapedHeadline ||
    dbLead?.headline?.trim() ||
    dbLead?.linkedinHeadline?.trim() ||
    expTitle ||
    dbContact?.headline?.trim() ||
    ''

  const resolvedCompany =
    scrapedCompany ||
    sanitizeLinkedInCompany(dbLead?.company) ||
    expCompany ||
    sanitizeLinkedInCompany(dbContact?.company) ||
    inferCompanyFromHeadline(resolvedHeadline) ||
    ''

  const resolvedAbout =
    scrapedAbout ||
    dbLead?.aboutSection?.slice(0, 600) ||
    dbLead?.linkedinAbout?.slice(0, 600) ||
    ''

  const canonicalUrl =
    rawLinkedinUrl && rawLinkedinUrl.includes('linkedin.com/in/')
      ? rawLinkedinUrl.split('?')[0]
      : cleanSlug
        ? `https://www.linkedin.com/in/${cleanSlug}`
        : ''

  // Persist / enrich lead in background so Company & Role stay saved across the platform
  if (resolvedName && cleanSlug) {
    void (async () => {
      try {
        if (dbLead) {
          if (
            (resolvedCompany && !dbLead.company) ||
            (resolvedHeadline && !dbLead.headline)
          ) {
            await prisma.lead.update({
              where: { id: dbLead.id },
              data: {
                company: dbLead.company || resolvedCompany || null,
                headline: dbLead.headline || resolvedHeadline || null,
              },
            })
          }
        } else {
          let list = await prisma.leadList.findFirst({
            where: { userId, name: 'Chrome Extension Leads' },
          })
          if (!list) {
            list = await prisma.leadList.create({
              data: { userId, name: 'Chrome Extension Leads' },
            })
          }
          const created = await prisma.lead.create({
            data: {
              leadListId: list.id,
              firstName,
              lastName: lastName || null,
              company: resolvedCompany || null,
              headline: resolvedHeadline || null,
              linkedinUrl: canonicalUrl || null,
              status: 'pending',
            },
          })
          if (resolvedCompany) {
            await linkToCompany({
              userId,
              entity: 'lead',
              entityId: created.id,
              name: resolvedCompany,
            }).catch(() => {})
          }
        }
      } catch {
        // Non-fatal background enrichment
      }
    })()
  }

  // Reuse pre-queued personalized LinkedIn message when available & not force-regenerating
  const savedQueuedMessage = pendingAction?.message?.trim() || ''
  let personalizedMessage = ''

  if (
    !forceRegenerate &&
    !instruction &&
    savedQueuedMessage &&
    !savedQueuedMessage.includes('{{') &&
    !/\[company\]/i.test(savedQueuedMessage)
  ) {
    personalizedMessage = savedQueuedMessage
  } else {
    const contextLines = [
      `Prospect Name: ${resolvedName || firstName}`,
      `First Name: ${firstName}`,
      `Company: ${resolvedCompany || 'Not listed on profile'}`,
      `Role / What they do: ${resolvedHeadline || 'Not listed on profile'}`,
      resolvedAbout ? `About summary: ${resolvedAbout}` : '',
      scrapedRecentPost ? `Recent LinkedIn post: ${scrapedRecentPost}` : '',
      activeAgent?.offerBrief ? `Sender Offer / Value Prop: ${activeAgent.offerBrief}` : '',
      meetingInfo?.url ? `Optional booking link (only include if natural): ${meetingInfo.url}` : '',
      instruction ? `User refinement instruction: ${instruction}` : '',
    ]
      .filter(Boolean)
      .join('\n')

    const prompt = `Write a ready-to-send, highly personalized LinkedIn direct message (2 to 3 short sentences, strictly under 265 characters) to ${firstName}.

${contextLines}

Strict rules:
- Start with "Hi ${firstName},"
- Specifically mention ${resolvedCompany ? `their company (${resolvedCompany}) and/or ` : ''}what they do (${resolvedHeadline || 'their work'}) in a natural, human way
- NEVER output placeholders like [Company], {{company}}, [Name], or brackets of any kind
- Keep it conversational, peer-to-peer, and end with a low-friction question
- Output ONLY the final message text, with no quotes or commentary`

    try {
      const raw = await generateText(prompt, { maxTokens: 140, userId })
      const cleaned = raw
        .trim()
        .replace(/^["']|["']$/g, '')
        .replace(/\[company\]|\{\{company\}\}/gi, resolvedCompany || 'your team')
        .replace(/\[first\s*name\]|\{\{firstname\}\}/gi, firstName)
        .trim()
      if (cleaned.length >= 25) {
        personalizedMessage = cleaned
      }
    } catch {
      // Fall through to deterministic personalized builder so user NEVER sees an error
    }

    if (!personalizedMessage) {
      personalizedMessage = buildSmartFallbackMessage({
        firstName,
        company: resolvedCompany,
        headline: resolvedHeadline,
        offerBrief: activeAgent?.offerBrief,
      })
    }
  }

  const latestMsg = dbConv?.messages?.[0] ?? null

  return NextResponse.json({
    prospect: {
      profileId: cleanSlug,
      name: resolvedName,
      firstName,
      lastName,
      company: resolvedCompany,
      headline: resolvedHeadline,
      linkedinUrl: canonicalUrl,
      fromDatabase: Boolean(dbLead || dbContact),
    },
    message: personalizedMessage,
    conversation: {
      alreadySent: Boolean(dbConv || dbContact),
      lastMessage: latestMsg?.body ?? null,
      hasReply: latestMsg?.direction === 'in' || dbContact?.status === 'replied',
    },
  })
}
