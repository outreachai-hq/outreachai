// Plan 8 — Drafts list + create.

import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const ALLOWED_CHANNELS = new Set(['email', 'linkedin', 'sms', 'whatsapp'])
const ALLOWED_STATUSES = new Set(['pending', 'edited', 'approved', 'sent', 'rejected', 'expired'])

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const status         = searchParams.get('status')
  const channel        = searchParams.get('channel')
  const campaignId     = searchParams.get('campaignId')
  const conversationId = searchParams.get('conversationId')

  if (status && !ALLOWED_STATUSES.has(status))
    return NextResponse.json({ error: 'invalid status' }, { status: 400 })
  if (channel && !ALLOWED_CHANNELS.has(channel))
    return NextResponse.json({ error: 'invalid channel' }, { status: 400 })

  const drafts = await prisma.draftMessage.findMany({
    where: {
      userId: session.user.id,
      ...(status ? { status } : { status: { in: ['pending', 'edited'] } }),
      ...(channel ? { channel } : {}),
      ...(campaignId ? { campaignId } : {}),
      ...(conversationId ? { conversationId } : {}),
    },
    orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    take: 200,
  })

  if (drafts.length === 0) {
    return NextResponse.json({ drafts })
  }

  const leadIds = [...new Set(drafts.map((d) => d.leadId).filter((id): id is string => Boolean(id)))]
  const contactIds = [...new Set(drafts.map((d) => d.contactId).filter((id): id is string => Boolean(id)))]
  const conversationIds = [...new Set(drafts.map((d) => d.conversationId).filter((id): id is string => Boolean(id)))]
  const campaignIds = [...new Set(drafts.map((d) => d.campaignId).filter((id): id is string => Boolean(id)))]

  const [leadsRes, contactsRes, conversationsRes, campaignsRes] = await Promise.all([
    leadIds.length > 0 && prisma.lead?.findMany
      ? prisma.lead.findMany({
          where: { id: { in: leadIds }, leadList: { userId: session.user.id } },
          select: { id: true, firstName: true, lastName: true, email: true, phone: true, company: true, linkedinUrl: true },
        })
      : Promise.resolve([]),
    contactIds.length > 0 && prisma.contact?.findMany
      ? prisma.contact.findMany({
          where: { id: { in: contactIds }, userId: session.user.id },
          select: { id: true, name: true, email: true, company: true, linkedinUrl: true },
        })
      : Promise.resolve([]),
    conversationIds.length > 0 && prisma.conversation?.findMany
      ? prisma.conversation.findMany({
          where: { id: { in: conversationIds }, userId: session.user.id },
          select: { id: true, participantName: true, participantEmail: true, participantUrl: true, smsPhone: true, channel: true },
        })
      : Promise.resolve([]),
    campaignIds.length > 0 && prisma.campaign?.findMany
      ? prisma.campaign.findMany({
          where: { id: { in: campaignIds }, userId: session.user.id },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ])

  const leadMap = new Map((Array.isArray(leadsRes) ? leadsRes : []).map((l) => [l.id, l]))
  const contactMap = new Map((Array.isArray(contactsRes) ? contactsRes : []).map((c) => [c.id, c]))
  const conversationMap = new Map((Array.isArray(conversationsRes) ? conversationsRes : []).map((c) => [c.id, c]))
  const campaignMap = new Map((Array.isArray(campaignsRes) ? campaignsRes : []).map((c) => [c.id, c.name]))

  const enrichedDrafts = drafts.map((d) => {
    const lead = d.leadId ? leadMap.get(d.leadId) : undefined
    const contact = d.contactId ? contactMap.get(d.contactId) : undefined
    const conversation = d.conversationId ? conversationMap.get(d.conversationId) : undefined

    const convLinkedinUrl =
      conversation && (conversation.channel === 'linkedin' || conversation.participantUrl?.includes('linkedin.com'))
        ? (conversation.participantUrl ?? null)
        : null

    let recipient: {
      name: string
      email?: string | null
      phone?: string | null
      company?: string | null
      linkedinUrl?: string | null
    } | null = null

    if (lead) {
      const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim()
      recipient = {
        name: fullName || contact?.name || conversation?.participantName || lead.email || lead.phone || 'Unknown lead',
        email: lead.email ?? contact?.email ?? conversation?.participantEmail ?? null,
        phone: lead.phone ?? conversation?.smsPhone ?? null,
        company: lead.company ?? contact?.company ?? null,
        linkedinUrl: lead.linkedinUrl ?? contact?.linkedinUrl ?? convLinkedinUrl,
      }
    } else if (contact) {
      recipient = {
        name: contact.name,
        email: contact.email ?? conversation?.participantEmail ?? null,
        phone: conversation?.smsPhone ?? null,
        company: contact.company ?? null,
        linkedinUrl: contact.linkedinUrl ?? convLinkedinUrl,
      }
    } else if (conversation) {
      recipient = {
        name: conversation.participantName,
        email: conversation.participantEmail ?? null,
        phone: conversation.smsPhone ?? null,
        company: null,
        linkedinUrl: convLinkedinUrl,
      }
    }

    const campaignName = d.campaignId ? (campaignMap.get(d.campaignId) ?? null) : null

    return {
      ...d,
      recipient,
      campaignName,
    }
  })

  return NextResponse.json({ drafts: enrichedDrafts })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))

  const channel = String(body.channel ?? '')
  if (!ALLOWED_CHANNELS.has(channel)) return NextResponse.json({ error: 'channel required' }, { status: 400 })

  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text) return NextResponse.json({ error: 'body required' }, { status: 400 })

  const draft = await prisma.draftMessage.create({
    data: {
      userId:         session.user.id,
      channel,
      subject:        typeof body.subject === 'string' ? body.subject : null,
      body:           text,
      conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
      leadId:         typeof body.leadId         === 'string' ? body.leadId         : null,
      contactId:      typeof body.contactId      === 'string' ? body.contactId      : null,
      campaignId:     typeof body.campaignId     === 'string' ? body.campaignId     : null,
      source:         'manual_draft',
      createdByAi:    false,
      status:         'pending',
      priority:       Number.isFinite(Number(body.priority)) ? Number(body.priority) : 0,
    },
  })
  return NextResponse.json({ draft }, { status: 201 })
}
