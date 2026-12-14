import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const clean = email.trim().toLowerCase()
  return clean || null
}

function normalizeLinkedInUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const clean = url
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .split(/[?#]/)[0]
    .replace(/\/+$/, '')
  return clean || null
}

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Fetch leads across all user lead lists that show real engagement or high ICP fit
  const rawLeads = await prisma.lead.findMany({
    where: {
      leadList: { userId: session.user.id },
      OR: [
        { status: { in: ['replied', 'in_progress', 'contacted', 'followup'] } },
        { openCount: { gt: 0 } },
        { clickCount: { gt: 0 } },
        { score: { gte: 70 } },
      ],
    },
    include: {
      campaignLeads: {
        include: { campaign: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
    orderBy: [{ openCount: 'desc' }, { score: 'desc' }, { createdAt: 'desc' }],
    take: 250,
  })

  const scoredCandidates = rawLeads.map((lead) => {
    const campaignLead = lead.campaignLeads[0]
    const statusLower = lead.status.toLowerCase()

    // Extract enrichment fallback phone/email if stored in customFields._enrichment
    const cf = lead.customFields && typeof lead.customFields === 'object' && !Array.isArray(lead.customFields)
      ? (lead.customFields as Record<string, unknown>)
      : null
    const enrichMeta = cf?._enrichment && typeof cf._enrichment === 'object' && !Array.isArray(cf._enrichment)
      ? (cf._enrichment as Record<string, unknown>)
      : null
    const fallbackEmail = Array.isArray(enrichMeta?.emails) && typeof enrichMeta.emails[0] === 'string'
      ? enrichMeta.emails[0]
      : null
    const fallbackPhone = Array.isArray(enrichMeta?.phones) && typeof enrichMeta.phones[0] === 'string'
      ? enrichMeta.phones[0]
      : null

    const email = lead.email ?? fallbackEmail ?? null
    const phone = lead.phone ?? fallbackPhone ?? null

    let signal = 'High ICP fit'
    let priority = 1
    if (statusLower === 'replied') {
      signal = 'Replied to outreach'
      priority = 5
    } else if (lead.clickCount > 0) {
      signal = lead.clickCount > 1 ? `Clicked email ${lead.clickCount}x` : 'Clicked email link'
      priority = 4
    } else if (lead.openCount >= 3) {
      signal = `Opened email ${lead.openCount}x`
      priority = 4
    } else if (lead.openCount > 0) {
      signal = 'Opened email'
      priority = 3
    } else if (['in_progress', 'contacted', 'followup'].includes(statusLower)) {
      signal = statusLower === 'followup' ? 'Awaiting follow-up' : 'In active campaign'
      priority = 2
    }

    return {
      priority,
      openCount: lead.openCount,
      item: {
        id: lead.id,
        firstName: lead.firstName,
        lastName: lead.lastName,
        company: lead.company,
        headline: lead.headline,
        linkedinUrl: lead.linkedinUrl,
        email,
        phone,
        score: lead.score,
        signal,
        status: lead.status,
        campaignName: campaignLead?.campaign?.name ?? null,
        lastActivityAt:
          lead.lastClickedAt?.toISOString() ??
          lead.lastOpenedAt?.toISOString() ??
          lead.createdAt.toISOString(),
      },
    }
  })

  // Sort by engagement priority first, then score desc, then openCount desc
  scoredCandidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority
    if (b.item.score !== a.item.score) return b.item.score - a.item.score
    return b.openCount - a.openCount
  })

  // Deduplicate by normalized email and normalized LinkedIn URL
  const seenEmails = new Set<string>()
  const seenLinkedIn = new Set<string>()
  const deduped: typeof scoredCandidates[number]['item'][] = []

  for (const { item } of scoredCandidates) {
    const normEmail = normalizeEmail(item.email)
    const normLi = normalizeLinkedInUrl(item.linkedinUrl)

    if ((normEmail && seenEmails.has(normEmail)) || (normLi && seenLinkedIn.has(normLi))) {
      continue
    }
    if (normEmail) seenEmails.add(normEmail)
    if (normLi) seenLinkedIn.add(normLi)

    deduped.push(item)
    if (deduped.length >= 100) break
  }

  return NextResponse.json(deduped)
}
