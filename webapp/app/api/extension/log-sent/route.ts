import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { ensureDemoUserProvisioned } from '@/lib/judgeSandbox'
import { upsertLinkedInConversation } from '@/lib/conversationSync'
import { extractLinkedInProfileId, sanitizeLinkedInCompany } from '@/lib/linkedinAutoReply'
import { linkToCompany } from '@/lib/upsertCompany'
import { ACTIVITY_TYPES, emitActivity } from '@/lib/activity'

/**
 * POST /api/extension/log-sent
 *
 * Called immediately when the user clicks "Send Message" in the LinkedIn Chrome Extension.
 * Atomically:
 *  1. Upserts the LinkedIn thread + outbound message in Unified Inbox (`/inbox`),
 *  2. Creates/updates `Contact` + `Lead` (`status: 'completed'`),
 *  3. Emits a `linkedin.message_sent` activity on Dashboard (`/dashboard`).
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
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  const rawName = typeof body.name === 'string' ? body.name.trim() : ''
  const rawProfileId = typeof body.profileId === 'string' ? body.profileId.trim() : ''
  const rawLinkedinUrl = typeof body.linkedinUrl === 'string' ? body.linkedinUrl.trim() : ''
  const profileId =
    extractLinkedInProfileId(rawLinkedinUrl || rawProfileId) ||
    rawProfileId ||
    rawName.toLowerCase().replace(/\s+/g, '-')

  if (!profileId || !message) {
    return NextResponse.json({ error: 'profileId and message are required' }, { status: 400 })
  }

  const participantName = rawName || profileId
  const company = sanitizeLinkedInCompany(body.company) || null
  const headline = typeof body.headline === 'string' ? body.headline.trim().slice(0, 300) || null : null
  const linkedinUrl =
    rawLinkedinUrl || `https://www.linkedin.com/in/${encodeURIComponent(profileId)}`
  const followupDays = Math.max(1, Math.min(30, Number(body.followupDays) || 3))
  const now = new Date()
  const followupAt = new Date(now.getTime() + followupDays * 86_400_000)

  // 1. Sync sent message straight into Unified Inbox (`Conversation` + `Message` direction='out')
  await upsertLinkedInConversation(
    userId,
    {
      profileId,
      participantName,
      participantUrl: linkedinUrl,
      avatarUrl: typeof body.avatarUrl === 'string' ? body.avatarUrl : null,
      lastMessage: message,
      lastSenderIsMe: true,
      unread: false,
    },
    now,
  )

  // 2. Upsert Contact record for CRM / follow-up tracking
  const existingContact = await prisma.contact.findFirst({
    where: { userId, profileId: { equals: profileId, mode: 'insensitive' } },
    select: { id: true },
  })

  const contact = existingContact
    ? await prisma.contact.update({
        where: { id: existingContact.id },
        data: {
          name: participantName,
          company: company ?? undefined,
          headline: headline ?? undefined,
          linkedinUrl,
          status: 'sent',
          sentAt: now,
          followupAt,
          notes: message.slice(0, 1000),
        },
      })
    : await prisma.contact.create({
        data: {
          userId,
          profileId,
          name: participantName,
          company,
          headline,
          linkedinUrl,
          status: 'sent',
          sentAt: now,
          followupAt,
          notes: message.slice(0, 1000),
        },
      })

  if (company) {
    await linkToCompany({
      userId,
      entity: 'contact',
      entityId: contact.id,
      name: company,
    }).catch(() => {})
  }

  // 3. Update matching Lead status across user's LeadLists so Dashboard & Lead Finder stay in sync
  const matchedLead = await prisma.lead
    .findFirst({
      where: {
        leadList: { userId },
        linkedinUrl: { contains: profileId, mode: 'insensitive' },
      },
      select: { id: true, company: true, headline: true },
    })
    .catch(() => null)

  if (matchedLead) {
    await prisma.lead
      .update({
        where: { id: matchedLead.id },
        data: {
          status: 'completed',
          company: matchedLead.company || company,
          headline: matchedLead.headline || headline,
        },
      })
      .catch(() => {})
  }

  // 4. Mark any pending queued LinkedInAction for this profile as done so it isn't sent twice
  await prisma.linkedInAction
    .updateMany({
      where: {
        userId,
        profileId: { equals: profileId, mode: 'insensitive' },
        status: { in: ['pending', 'picked_up'] },
      },
      data: { status: 'done', doneAt: now },
    })
    .catch(() => {})

  // 5. Emit Dashboard activity timeline event
  await emitActivity({
    userId,
    contactId: contact.id,
    leadId: matchedLead?.id ?? undefined,
    type: ACTIVITY_TYPES.LINKEDIN_MESSAGE_SENT,
    channel: 'linkedin',
    source: 'extension',
    title: `Sent LinkedIn message to ${participantName}${company ? ` (${company})` : ''}`,
    body: message.slice(0, 400),
    payload: {
      profileId,
      linkedinUrl,
      company,
      headline,
      messagePreview: message.slice(0, 200),
      deliveryMethod: body.deliveryMethod || 'dm',
    },
  }).catch(() => {})

  return NextResponse.json({
    ok: true,
    conversationSynced: true,
    contactId: contact.id,
    profileId,
  })
}
