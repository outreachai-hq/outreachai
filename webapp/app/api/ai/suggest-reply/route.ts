import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { generateText, getAvailableProviders, isAIProvider } from '@/lib/ai'

function cleanProspectFirstName(rawName: unknown): string {
  if (typeof rawName !== 'string') return 'there'
  const trimmed = rawName.trim()
  if (!trimmed || /^[\d+\-\s().]+$/.test(trimmed)) return 'there'
  const first = trimmed.split(/\s+/)[0]?.replace(/[^a-zA-Z'-]/g, '') ?? ''
  return first.length >= 2 ? first : 'there'
}

function extractUrlFromText(text: string | undefined): string | null {
  if (!text) return null
  const match = text.match(/https?:\/\/[^\s)]+/i)
  return match ? match[0] : null
}

function buildSmartFallbackReply(opts: {
  firstName: string
  lastInbound: string
  lastSenderIsMe: boolean
  channel: string
  bookingUrl: string | null
}): string {
  const { firstName, lastInbound, lastSenderIsMe, channel, bookingUrl } = opts
  const msg = lastInbound.toLowerCase()
  const isChat = channel === 'whatsapp' || channel === 'linkedin' || channel === 'sms'

  if (lastSenderIsMe || !lastInbound.trim()) {
    return bookingUrl
      ? `Hi ${firstName}, circling back briefly in case my earlier note got buried. If exploring this is on your radar, feel free to grab a quick 15-min slot whenever convenient: ${bookingUrl}`
      : `Hi ${firstName}, circling back briefly in case my earlier note got buried — would a quick 15-minute chat later this week make sense?`
  }

  if (/\bout of (the )?office\b|\booo\b|\bvacation\b|\bannual leave\b/.test(msg)) {
    return `Thanks for the heads-up, ${firstName}! Hope you have a great time away — I'll circle back once you're back at your desk.`
  }

  if (/\bnot interested\b|\bunsubscribe\b|\bno thanks\b|\bpass for now\b/.test(msg)) {
    return `Totally understood, ${firstName} — appreciate you letting me know! Wishing you and the team a great quarter ahead.`
  }

  if (/\bprice\b|\bpricing\b|\bcost\b|\bbudget\b|\brates?\b|\bhow much\b/.test(msg)) {
    return bookingUrl
      ? `Great question, ${firstName}! Pricing is 100% outcome-based with zero seat fees, so you only pay for verified results. Happy to walk through exact numbers for your volume in 15 mins: ${bookingUrl}`
      : `Great question, ${firstName}! Pricing is outcome-based with zero seat fees, so it scales directly with verified results — happy to share a tailored breakdown on a quick 15-minute call this week.`
  }

  if (
    /\binterested\b|\btell me more\b|\bsounds good\b|\bsend\b|\bschedule\b|\bcall\b|\bchat\b|\btuesday\b|\bthursday\b|\btime\b|\bslot\b|\bcalendar\b/.test(
      msg,
    )
  ) {
    return bookingUrl
      ? `Awesome, thanks for getting back to me, ${firstName}! Would love to walk through specifics tailored to your workflow — grab any 15-min slot that suits you best here: ${bookingUrl}`
      : `Awesome, thanks for getting back to me, ${firstName}! Would Thursday morning or Friday afternoon work better for a quick 15-minute walkthrough?`
  }

  if (/\bbusy\b|\bnext quarter\b|\blater\b|\bcurrently using\b|\balready have\b/.test(msg)) {
    return bookingUrl
      ? `Makes total sense, ${firstName} — appreciate the transparency. Whenever timing opens up, feel free to grab a quick 15-min benchmark chat here with zero pressure: ${bookingUrl}`
      : `Makes total sense, ${firstName} — appreciate the transparency! Happy to send over a concise 1-pager for reference now and reconnect closer to next quarter.`
  }

  if (isChat) {
    return bookingUrl
      ? `Thanks for the reply, ${firstName}! Happy to keep it super brief and show how this fits your setup — feel free to pick any 15-min time here: ${bookingUrl}`
      : `Thanks for the reply, ${firstName}! Happy to share quick specifics — open to a brief 15-min chat later this week?`
  }

  return bookingUrl
    ? `Thanks for getting back to me, ${firstName}! I'd love to answer any questions and walk through a quick tailored overview. Feel free to grab a convenient 15-minute slot here: ${bookingUrl}`
    : `Thanks for getting back to me, ${firstName}! I'd love to share a quick tailored overview — do you have 15 minutes free later this week?`
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = session.user.id
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const {
    threadMessages,
    leadName,
    participantName,
    lastMessage,
    lastSenderIsMe,
    channel,
    context,
    provider,
    model,
  } = body as Record<string, unknown>

  const resolvedName =
    (typeof participantName === 'string' && participantName.trim()) ||
    (typeof leadName === 'string' && leadName.trim()) ||
    'Prospect'
  const firstName = cleanProspectFirstName(resolvedName)
  const resolvedChannel = typeof channel === 'string' ? channel.toLowerCase() : 'linkedin'

  const normalizedThread: Array<{ sender: string; text: string }> = Array.isArray(threadMessages)
    ? threadMessages.filter(
        (m): m is { sender: string; text: string } =>
          Boolean(m && typeof m === 'object' && typeof (m as { text?: unknown }).text === 'string'),
      )
    : []

  const latestInbound =
    (typeof lastMessage === 'string' && lastMessage.trim()) ||
    [...normalizedThread].reverse().find((m) => m.sender !== 'You')?.text ||
    normalizedThread[normalizedThread.length - 1]?.text ||
    ''

  let bookingUrl = extractUrlFromText(typeof context === 'string' ? context : undefined)
  if (!bookingUrl) {
    const mp = await prisma.meetingPage
      .findUnique({ where: { userId }, select: { slug: true, active: true } })
      .catch(() => null)
    if (mp?.slug && mp.active) {
      const appBase = (
        req.nextUrl.origin ||
        process.env.NEXT_PUBLIC_APP_URL ||
        'https://outreachai.in'
      ).replace(/\/$/, '')
      bookingUrl = `${appBase}/meet/${mp.slug}`
    }
  }

  const providers = await getAvailableProviders(userId)

  if (providers.length > 0) {
    const prompt = `You are an expert sales development representative replying on ${resolvedChannel}. Generate a warm, natural reply to this conversation thread.

Lead name: ${resolvedName}
Context: ${typeof context === 'string' && context ? context : `${resolvedChannel} outreach`}${bookingUrl ? `\nBooking link (include naturally if inviting to chat): ${bookingUrl}` : ''}

Conversation (most recent last):
${normalizedThread.length > 0 ? normalizedThread.map((m) => `${m.sender}: ${m.text}`).join('\n') : latestInbound || 'No messages yet'}

Write a concise, personalized reply (2-3 sentences max). Be warm and human, not salesy.
Output ONLY the reply text, nothing else.`

    try {
      const reply = await generateText(prompt, {
        provider: isAIProvider(provider) ? provider : undefined,
        model: typeof model === 'string' ? model : undefined,
        maxTokens: 300,
        userId,
      })
      if (reply?.trim()) {
        return NextResponse.json({
          reply: reply.trim(),
          suggestion: reply.trim(),
          mode: 'llm',
        })
      }
    } catch {
      // Fall back to deterministic smart reply when external provider errors
    }
  }

  const fallbackReply = buildSmartFallbackReply({
    firstName,
    lastInbound: latestInbound,
    lastSenderIsMe: Boolean(lastSenderIsMe),
    channel: resolvedChannel,
    bookingUrl,
  })

  return NextResponse.json({
    reply: fallbackReply,
    suggestion: fallbackReply,
    mode: 'builtin_workspace_ai',
  })
}
