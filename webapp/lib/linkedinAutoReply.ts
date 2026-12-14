import crypto from 'crypto'
import { prisma } from './prisma'
import { generateText, getAvailableProviders } from './ai'
import { classifyReplyIfNeeded } from './classifyReply'

const OPT_OUT_PATTERNS = [
  /\bnot\s+interested\b/i,
  /\bunsubscribe\b/i,
  /\bremove\s+me\b/i,
  /\bstop\s+messaging\b/i,
  /\bout\s+of\s+(the\s+)?office\b/i,
]

export function extractLinkedInProfileId(rawUrlOrHandle: string | null | undefined): string | null {
  if (!rawUrlOrHandle) return null
  const trimmed = rawUrlOrHandle.trim()
  if (!trimmed) return null

  const inMatch = trimmed.match(/linkedin\.com\/in\/([^/?#]+)/i)
  if (inMatch?.[1]) {
    return decodeURIComponent(inMatch[1]).trim().toLowerCase()
  }

  if (!trimmed.includes('/') && !trimmed.includes(' ')) {
    return trimmed.replace(/^@/, '').toLowerCase()
  }

  return null
}

/**
 * Ensures the user has an active `/meet/{slug}` booking page so LinkedIn replies
 * and bulk outreach can always include a live scheduling link without extra setup.
 */
export async function ensureUserMeetingUrl(
  userId: string,
  originFallback?: string,
): Promise<{ id: string; slug: string; url: string }> {
  const appBase = (
    originFallback ||
    process.env.NEXT_PUBLIC_APP_URL ||
    'https://outreachai.in'
  ).replace(/\/$/, '')

  const existing = await prisma.meetingPage.findUnique({
    where: { userId },
    select: { id: true, slug: true, active: true },
  })

  if (existing) {
    if (!existing.active) {
      await prisma.meetingPage.update({
        where: { id: existing.id },
        data: { active: true },
      })
    }
    return { id: existing.id, slug: existing.slug, url: `${appBase}/meet/${existing.slug}` }
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true },
  })

  const rawBase = (user?.name || user?.email?.split('@')[0] || 'call')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24) || 'call'

  const suffix = crypto.randomBytes(2).toString('hex')
  const candidateSlug = `${rawBase}-${suffix}`

  const created = await prisma.meetingPage.create({
    data: {
      userId,
      slug: candidateSlug,
      title: user?.name ? `Quick Call with ${user.name}` : 'Quick 20-Min Intro Call',
      description: 'Pick any slot that works best for a quick intro chat.',
      duration: 20,
      timezone: 'Asia/Kolkata',
      weeklyHours: {
        mon: [[9, 18]],
        tue: [[9, 18]],
        wed: [[9, 18]],
        thu: [[9, 18]],
        fri: [[9, 18]],
      },
      active: true,
    },
    select: { id: true, slug: true },
  })

  return { id: created.id, slug: created.slug, url: `${appBase}/meet/${created.slug}` }
}

const INVALID_COMPANY_PATTERNS = [
  /^and\s+/i,
  /^or\s+/i,
  /^at\s+/i,
  /^(cto|ceo|cfo|coo|cmo|cio|cpo|founder|co-founder|cofounder|vp|vice\s+president|director|owner|partner|president|head|manager|lead|principal|consultant|advisor|stealth|self-employed|freelance|your\s+team|our\s+team|unknown|n\/a|none|null|undefined)$/i,
]

export function sanitizeLinkedInCompany(raw: string | null | undefined): string | null {
  if (!raw) return null
  const cleaned = raw.trim().replace(/^[@|•·\-–—,\s]+|[@|•·\-–—,\s]+$/g, '').trim()
  if (cleaned.length < 2 || cleaned.length > 80) return null
  if (INVALID_COMPANY_PATTERNS.some((re) => re.test(cleaned))) return null
  return cleaned
}

export function renderLinkedInTemplate(
  template: string,
  vars: {
    firstName: string
    lastName?: string | null
    company?: string | null
    headline?: string | null
    aiOpener?: string | null
    meetingLink?: string
  },
): string {
  const first = vars.firstName?.trim() || 'there'
  const last = vars.lastName?.trim() || ''
  const full = `${first} ${last}`.trim()
  const validCompany = sanitizeLinkedInCompany(vars.company)
  const headline = vars.headline?.trim() || 'your role'
  const opener = vars.aiOpener?.trim() || ''
  const meetingLink = vars.meetingLink?.trim() || ''

  let processed = template
  if (!validCompany) {
    processed = processed
      .replace(/noticed\s+what\s+you(?:'|’)re\s+building\s+at\s+\{\{\s*company\s*\}\}/gi, 'noticed your work recently')
      .replace(/what\s+you(?:'|’)re\s+building\s+at\s+\{\{\s*company\s*\}\}/gi, 'your recent work')
      .replace(/loved\s+what\s+\{\{\s*company\s*\}\}\s+is\s+building/gi, 'noticed your work recently')
      .replace(/building\s+at\s+\{\{\s*company\s*\}\}/gi, 'noticed your work recently')
      .replace(/\s+at\s+\{\{\s*company\s*\}\}/gi, '')
      .replace(/\{\{\s*company\s*\}\}/gi, 'your work recently')
  } else {
    processed = processed.replace(/\{\{\s*company\s*\}\}/gi, validCompany)
  }

  return processed
    .replace(/noticed\s+what\s+you(?:'|’)re\s+building\s+at\s+your\s+team/gi, 'noticed your work recently')
    .replace(/building\s+at\s+your\s+team/gi, 'noticed your work recently')
    .replace(/\{\{\s*firstName\s*\}\}/gi, first)
    .replace(/\{\{\s*lastName\s*\}\}/gi, last)
    .replace(/\{\{\s*name\s*\}\}/gi, full)
    .replace(/\{\{\s*headline\s*\}\}/gi, headline)
    .replace(/\{\{\s*aiOpener\s*\}\}/gi, opener)
    .replace(/\{\{\s*meetingLink\s*\}\}/gi, meetingLink)
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Generates a natural conversational LinkedIn reply + meeting scheduling link
 * whenever a prospect replies on LinkedIn (`!lastSenderIsMe`).
 */
export async function generateLinkedInConversationReply(opts: {
  userId: string
  conversationId: string
  originFallback?: string
}): Promise<{ reply: string; meetingUrl: string } | null> {
  const conv = await prisma.conversation.findFirst({
    where: { id: opts.conversationId, userId: opts.userId },
    include: {
      messages: { orderBy: { sentAt: 'asc' }, take: 12 },
    },
  })
  if (!conv || conv.messages.length === 0) return null

  const { url: meetingUrl } = await ensureUserMeetingUrl(opts.userId, opts.originFallback)
  const firstName = conv.participantName.split(' ')[0] || 'there'
  const lastMsg = conv.messages[conv.messages.length - 1]

  if (OPT_OUT_PATTERNS.some((re) => re.test(lastMsg.body))) {
    return null
  }

  const providers = await getAvailableProviders(opts.userId)
  if (providers.length === 0) {
    return {
      reply: `Thanks for getting back to me, ${firstName}! Would love to walk through this briefly — feel free to grab any 20-min slot that works for you here: ${meetingUrl}`,
      meetingUrl,
    }
  }

  const transcript = conv.messages
    .slice(-8)
    .map((m) => `${m.direction === 'in' ? conv.participantName : 'Me'}: ${m.body}`)
    .join('\n')

  const prompt = [
    'You are replying in a 1-to-1 LinkedIn DM conversation on behalf of the sender.',
    'Goal: Reply naturally and warmly to the prospect’s latest message, answer or acknowledge their point directly, and smoothly invite them to pick a quick slot on the sender’s booking link.',
    `Booking link (include this exact URL naturally if they seem open, curious, or asking a question): ${meetingUrl}`,
    'Rules: Keep it conversational and concise (2 to 4 short sentences, under 70 words). No subject line, no placeholders like [Name], no robotic corporate clichés. Output ONLY the message text.',
    `\nConversation history:\n${transcript}`,
  ].join('\n')

  try {
    const aiText = (await generateText(prompt, { userId: opts.userId, maxTokens: 180 })).trim()
    if (aiText.length >= 15) {
      return { reply: aiText, meetingUrl }
    }
  } catch {
    // Fall back to deterministic human template below
  }

  return {
    reply: `Appreciate the reply, ${firstName}! Happy to share specifics and keep it super brief — you can grab any time that suits you here: ${meetingUrl}`,
    meetingUrl,
  }
}

/**
 * Processes newly synced inbound LinkedIn replies:
 * 1) Classifies reply intent (`interested`, `not_interested`, etc.)
 * 2) If `user.aiReplyAutoDraft` includes LinkedIn (`'linkedin'` or `'both'`), creates a
 *    ready-to-send LinkedIn follow-up draft with the user's booking link in Outreach Queue.
 */
export async function handleLinkedInInboundReplies(
  userId: string,
  profileIds: string[],
  originFallback?: string,
): Promise<number> {
  if (profileIds.length === 0) return 0

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiReplyAutoDraft: true },
  })
  const autoDraftEnabled =
    user?.aiReplyAutoDraft === 'linkedin' || user?.aiReplyAutoDraft === 'both'

  const conversations = await prisma.conversation.findMany({
    where: {
      userId,
      channel: 'linkedin',
      linkedinProfileId: { in: profileIds },
    },
    include: {
      messages: { orderBy: { sentAt: 'desc' }, take: 1 },
    },
  })

  let drafted = 0
  for (const conv of conversations) {
    const latest = conv.messages[0]
    if (!latest || latest.direction !== 'in') continue

    await classifyReplyIfNeeded(userId, conv.id).catch(() => {})

    if (!autoDraftEnabled) continue
    if (OPT_OUT_PATTERNS.some((re) => re.test(latest.body))) continue

    // Avoid duplicate pending drafts for the same conversation
    const existingPending = await prisma.draftMessage.findFirst({
      where: {
        userId,
        conversationId: conv.id,
        status: { in: ['pending', 'edited'] },
      },
      select: { id: true },
    })
    if (existingPending) continue

    const generated = await generateLinkedInConversationReply({
      userId,
      conversationId: conv.id,
      originFallback,
    })
    if (!generated) continue

    await prisma.draftMessage.create({
      data: {
        userId,
        channel: 'linkedin',
        conversationId: conv.id,
        leadId: conv.leadId,
        contactId: conv.contactId,
        body: generated.reply,
        status: 'pending',
        createdByAi: true,
        source: 'ai',
      },
    })
    drafted++
  }

  return drafted
}
