import { prisma } from '@/lib/prisma'
import {
  ensureUserMeetingUrl,
  extractLinkedInProfileId,
  renderLinkedInTemplate,
} from '@/lib/linkedinAutoReply'

export type LinkedInQueueActionType = 'chat_message' | 'connection_request'

export interface QueuedLinkedInItem {
  actionId: string
  leadId: string
  name: string
  company: string | null
  profileId: string
  linkedinUrl: string
  message: string
  actionType: LinkedInQueueActionType
}

export interface QueueLinkedInResult {
  queuedItems: QueuedLinkedInItem[]
  skippedNoLinkedInUrl: number
  skippedAlreadyMessaged: number
  meetingUrl: string | null
}

/**
 * Queues LinkedIn DMs or connection requests for the Chrome extension, which sends
 * them from the user's own LinkedIn (it also polls this queue every 2 minutes).
 * Skips leads without a profile URL and profiles that already got this action type
 * in the last 30 days, and mirrors each message into the Unified Inbox.
 */
export async function queueLinkedInActions(opts: {
  userId: string
  leadIds: string[]
  actionType: LinkedInQueueActionType
  messageTemplate: string
  origin: string
  autoReplyAndBook?: boolean
}): Promise<QueueLinkedInResult> {
  const { userId, actionType, messageTemplate } = opts
  const meeting = await ensureUserMeetingUrl(userId, opts.origin)

  // Enable AI LinkedIn reply auto-drafting when requested so inbound replies automatically
  // get a conversational follow-up + meeting link ready in Inbox / Outreach Queue.
  if (opts.autoReplyAndBook !== false) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { aiReplyAutoDraft: true },
    })
    const currentMode = user?.aiReplyAutoDraft ?? 'off'
    if (currentMode === 'off' || currentMode === 'email') {
      await prisma.user.update({
        where: { id: userId },
        data: { aiReplyAutoDraft: currentMode === 'email' ? 'both' : 'linkedin' },
      })
    }
  }

  const leads = await prisma.lead.findMany({
    where: {
      id: { in: opts.leadIds.slice(0, 200) },
      leadList: { userId },
    },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      company: true,
      headline: true,
      linkedinUrl: true,
      aiOpener: true,
    },
  })

  const now = new Date()
  let skippedNoLinkedInUrl = 0
  let skippedAlreadyMessaged = 0

  // A repeated click (or "Send All" over a list that was already messaged) must not
  // DM the same person twice: skip profiles with a live or delivered action of this
  // type in the last 30 days, and duplicates inside this request.
  const candidateProfileIds = leads
    .map((l) => extractLinkedInProfileId(l.linkedinUrl))
    .filter((p): p is string => Boolean(p))
  const recentActions = candidateProfileIds.length
    ? await prisma.linkedInAction.findMany({
        where: {
          userId,
          actionType,
          profileId: { in: candidateProfileIds },
          status: { in: ['pending', 'picked_up', 'done'] },
          createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) },
        },
        select: { profileId: true },
      })
    : []
  const alreadyMessaged = new Set(recentActions.map((a) => a.profileId.toLowerCase()))

  // Switching a list from DMs to connection requests: DMs still waiting in the queue for the
  // same people are retired, so a later "Resume" or extension queue pull cannot send both.
  if (actionType === 'connection_request' && candidateProfileIds.length) {
    await prisma.linkedInAction.updateMany({
      where: {
        userId,
        actionType: 'chat_message',
        status: 'pending',
        profileId: { in: candidateProfileIds.filter((p) => !alreadyMessaged.has(p.toLowerCase())) },
      },
      data: { status: 'failed', error: 'Replaced by a connection request' },
    })
  }

  const queuedItems: QueuedLinkedInItem[] = []

  for (const lead of leads) {
    const profileId = extractLinkedInProfileId(lead.linkedinUrl)
    if (!profileId || !lead.linkedinUrl) {
      skippedNoLinkedInUrl++
      continue
    }
    if (alreadyMessaged.has(profileId)) {
      skippedAlreadyMessaged++
      continue
    }
    alreadyMessaged.add(profileId)

    let rendered = renderLinkedInTemplate(messageTemplate, {
      firstName: lead.firstName,
      lastName: lead.lastName,
      company: lead.company,
      headline: lead.headline,
      aiOpener: lead.aiOpener,
      meetingLink: meeting.url,
    })

    // LinkedIn connection notes are capped at 300 characters
    if (actionType === 'connection_request' && rendered.length > 300) {
      rendered = `${rendered.slice(0, 297).trimEnd()}...`
    }

    const fullName = `${lead.firstName} ${lead.lastName ?? ''}`.trim() || profileId

    const existingContact = await prisma.contact.findFirst({
      where: { userId, profileId },
      select: { id: true },
    })

    const contact = existingContact
      ? await prisma.contact.update({
          where: { id: existingContact.id },
          data: {
            name: fullName,
            company: lead.company ?? undefined,
            headline: lead.headline ?? undefined,
            linkedinUrl: lead.linkedinUrl,
            status: 'sent',
          },
          select: { id: true },
        })
      : await prisma.contact.create({
          data: {
            userId,
            profileId,
            name: fullName,
            company: lead.company,
            headline: lead.headline,
            linkedinUrl: lead.linkedinUrl,
            status: 'sent',
          },
          select: { id: true },
        })

    const conv = await prisma.conversation.upsert({
      where: {
        userId_channel_linkedinProfileId: {
          userId,
          channel: 'linkedin',
          linkedinProfileId: profileId,
        },
      },
      update: {
        participantName: fullName,
        participantUrl: lead.linkedinUrl,
        leadId: lead.id,
        contactId: contact.id,
        lastSenderIsMe: true,
        unread: false,
        lastMessageAt: now,
        syncedAt: now,
      },
      create: {
        userId,
        channel: 'linkedin',
        linkedinProfileId: profileId,
        participantName: fullName,
        participantUrl: lead.linkedinUrl,
        leadId: lead.id,
        contactId: contact.id,
        lastSenderIsMe: true,
        unread: false,
        lastMessageAt: now,
        syncedAt: now,
      },
      select: { id: true },
    })

    const action = await prisma.linkedInAction.create({
      data: {
        userId,
        leadId: lead.id,
        profileId,
        profileUrl: lead.linkedinUrl,
        actionType,
        message: rendered,
        status: 'pending',
      },
    })

    await prisma.message.create({
      data: {
        conversationId: conv.id,
        direction: 'out',
        body: rendered,
        externalId: action.id,
        sentAt: now,
      },
    })

    await prisma.lead.update({
      where: { id: lead.id },
      data: { status: 'in_progress' },
    })

    queuedItems.push({
      actionId: action.id,
      leadId: lead.id,
      name: fullName,
      company: lead.company,
      profileId,
      linkedinUrl: lead.linkedinUrl,
      message: rendered,
      actionType,
    })
  }

  return {
    queuedItems,
    skippedNoLinkedInUrl,
    skippedAlreadyMessaged,
    meetingUrl: meeting.url,
  }
}
