// Chrome-extension sync endpoint. The extension scrapes LinkedIn messaging
// surfaces (/messaging list, /messaging/thread/*, and bottom-right chat popups)
// and POSTs threads here. Syncs into Unified Inbox (`Conversation` + `Message`)
// AND notifies the Dashboard (`LeadActivity` + `Lead` / `Contact` status).

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { ensureDemoUserProvisioned } from '@/lib/judgeSandbox'
import { dualWriteLinkedInThreads } from '@/lib/conversationSync'
import { handleLinkedInInboundReplies } from '@/lib/linkedinAutoReply'
import { ACTIVITY_TYPES, emitActivity } from '@/lib/activity'

export async function POST(req: NextRequest) {
  let userId = await getUserId(req)
  if (!userId) {
    const demoUser = await ensureDemoUserProvisioned().catch(() => null)
    userId = demoUser?.id ?? null
  }
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  const threads: Array<{
    profileId: string
    participantName: string
    participantUrl?: string
    avatarUrl?: string
    lastMessage: string
    lastSenderIsMe: boolean
    unread: boolean
  }> = body.threads ?? []

  if (!Array.isArray(threads) || threads.length === 0)
    return NextResponse.json({ error: 'threads array required' }, { status: 400 })

  if (threads.length > 200)
    return NextResponse.json({ error: 'max 200 threads per sync' }, { status: 400 })

  const now = new Date()

  // Detect brand-new incoming replies BEFORE upserting so we only emit Dashboard alerts once per reply
  const inboundCandidates = threads.filter(
    (t) => !t.lastSenderIsMe && t.profileId && t.lastMessage?.trim(),
  )
  const newlyReplied: typeof inboundCandidates = []

  if (inboundCandidates.length > 0) {
    const existingConvs = await prisma.conversation
      .findMany({
        where: {
          userId,
          channel: 'linkedin',
          linkedinProfileId: { in: inboundCandidates.map((t) => t.profileId) },
        },
        include: {
          messages: {
            orderBy: { sentAt: 'desc' },
            take: 1,
            select: { body: true, direction: true },
          },
        },
      })
      .catch(() => [])

    const latestByProfile = new Map(
      existingConvs.map((c) => [c.linkedinProfileId || '', c.messages[0] ?? null]),
    )

    for (const cand of inboundCandidates) {
      const prev = latestByProfile.get(cand.profileId)
      if (!prev || prev.direction !== 'in' || prev.body !== cand.lastMessage) {
        newlyReplied.push(cand)
      }
    }
  }

  const repliedProfileIds = threads.filter((t) => !t.lastSenderIsMe).map((t) => t.profileId)
  if (repliedProfileIds.length > 0) {
    await prisma.contact
      .updateMany({
        where: { userId, profileId: { in: repliedProfileIds }, status: { not: 'replied' } },
        data: { status: 'replied' },
      })
      .catch(() => {})
  }

  let written = 0
  let errors = 0
  try {
    const r = await dualWriteLinkedInThreads(userId, threads, now)
    written = r.written
    errors = r.errors
  } catch (err) {
    console.error('[/api/inbox/sync] conversation write top-level failed', err)
    errors = threads.length
  }

  // Update Lead status + emit Dashboard Activity notifications for every brand-new LinkedIn reply
  if (newlyReplied.length > 0) {
    for (const rep of newlyReplied) {
      const matchedLead = await prisma.lead
        .findFirst({
          where: {
            leadList: { userId },
            linkedinUrl: { contains: rep.profileId, mode: 'insensitive' },
          },
          select: { id: true },
        })
        .catch(() => null)

      if (matchedLead) {
        await prisma.lead
          .update({
            where: { id: matchedLead.id },
            data: { status: 'replied' },
          })
          .catch(() => {})
      }

      await emitActivity({
        userId,
        leadId: matchedLead?.id ?? undefined,
        type: ACTIVITY_TYPES.LINKEDIN_MESSAGE_RECEIVED,
        channel: 'linkedin',
        source: 'extension',
        title: `New LinkedIn reply from ${rep.participantName || rep.profileId}`,
        body: rep.lastMessage.slice(0, 400),
        payload: {
          profileId: rep.profileId,
          participantName: rep.participantName,
          snippet: rep.lastMessage.slice(0, 240),
        },
      }).catch(() => {})
    }
  }

  // Classify inbound replies and auto-draft next conversational reply + meeting link when enabled
  if (repliedProfileIds.length > 0) {
    const origin = (req.nextUrl ?? new URL(req.url)).origin
    handleLinkedInInboundReplies(userId, repliedProfileIds, origin).catch((err) => {
      console.error('[/api/inbox/sync] auto-reply draft error', err)
    })
  }

  return NextResponse.json({
    synced: threads.length,
    written,
    errors,
    newRepliesCount: newlyReplied.length,
    newReplies: newlyReplied.map((r) => ({
      profileId: r.profileId,
      participantName: r.participantName,
      lastMessage: r.lastMessage,
    })),
  })
}
