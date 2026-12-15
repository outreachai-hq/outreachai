import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getUserId } from '@/lib/getUserId'
import { Activity } from '@/lib/activity'
import { upsertLinkedInConversation } from '@/lib/conversationSync'

const LINKEDIN_MAX_ATTEMPTS = 3

// PATCH — extension reports done or failed for a LinkedIn action
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const body = await req.json().catch(() => null)
  const { status, error } = (body ?? {}) as { status?: 'done' | 'failed'; error?: string }

  if (status !== 'done' && status !== 'failed') {
    return NextResponse.json({ error: 'status must be "done" or "failed"' }, { status: 400 })
  }

  const action = await prisma.linkedInAction.findFirst({ where: { id, userId } })
  if (!action) return NextResponse.json({ error: 'Action not found' }, { status: 404 })

  // Only the first report for an action counts. The extension can call back
  // twice for one step; a second "done" must not advance the sequence again.
  const settled = await prisma.linkedInAction.updateMany({
    where: { id, userId, status: { in: ['pending', 'picked_up'] } },
    data: { status, doneAt: new Date(), error: error ? String(error).slice(0, 500) : null },
  })
  if (settled.count === 0) {
    return NextResponse.json({ ok: true, actionId: id, status: action.status, duplicate: true })
  }

  if (status === 'done') {
    const leadInfo = action.leadId
      ? await prisma.lead
          .findUnique({
            where: { id: action.leadId },
            select: { firstName: true, lastName: true, linkedinUrl: true },
          })
          .catch(() => null)
      : null
    const participantName = leadInfo
      ? [leadInfo.firstName, leadInfo.lastName].filter(Boolean).join(' ').trim() || action.profileId
      : action.profileId

    if (action.profileId && action.message) {
      await upsertLinkedInConversation(userId, {
        profileId: action.profileId,
        participantName,
        participantUrl:
          leadInfo?.linkedinUrl || `https://www.linkedin.com/in/${action.profileId}`,
        lastMessage: action.message,
        lastSenderIsMe: true,
        unread: false,
      }).catch(() => {})
    }
  }

  if (status === 'done' && action.leadId) {
    await prisma.lead.update({
      where: { id: action.leadId },
      data: { status: 'completed' },
    }).catch(() => {})

    if (!action.campaignLeadId) {
      Activity.linkedInDone({
        userId,
        leadId: action.leadId,
        actionType: action.actionType,
      }).catch(() => {})
    }
  }

  // On success, advance the campaign lead to the next step
  if (status === 'done' && action.campaignLeadId) {
    const cl = await prisma.campaignLead.findUnique({
      where: { id: action.campaignLeadId },
      include: { campaign: { include: { sequence: true } } },
    })

    if (cl) {
      type Step = { id?: string; waitDays?: number }
      const steps = (cl.campaign.sequence.steps ?? []) as Step[]
      const nextStep = steps[cl.currentStep + 1]

      await prisma.campaignLead.update({
        where: { id: cl.id },
        data: {
          currentStep: cl.currentStep + 1,
          // The runner looks steps up by currentStepId first; leaving the old id
          // would make it queue this same LinkedIn action again.
          currentStepId: nextStep?.id ?? null,
          status: nextStep ? 'pending' : 'completed',
          nextActionAt: nextStep
            ? new Date(Date.now() + (nextStep.waitDays ?? 1) * 86_400_000)
            : null,
          attempts: 0,
          lastError: null,
        },
      })

      // Activity timeline — extension confirmed the action landed.
      Activity.linkedInDone({
        userId,
        leadId: cl.leadId,
        actionType: action.actionType,
        campaignId: cl.campaignId,
      }).catch(() => {})
    }
  }

  // On failure, retry with backoff; give up after a few tries instead of
  // re-queuing the same broken profile on every cron run forever.
  if (status === 'failed' && action.campaignLeadId) {
    const cl = await prisma.campaignLead.findUnique({
      where: { id: action.campaignLeadId },
      select: { attempts: true },
    })
    if (cl) {
      const attempts = cl.attempts + 1
      const giveUp = attempts >= LINKEDIN_MAX_ATTEMPTS
      await prisma.campaignLead.update({
        where: { id: action.campaignLeadId },
        data: {
          status: giveUp ? 'failed' : 'pending',
          attempts,
          lastError: (error ? String(error) : 'LinkedIn action failed').slice(0, 500),
          lastAttemptAt: new Date(),
          nextActionAt: giveUp ? null : new Date(Date.now() + attempts * 60 * 60_000),
        },
      })
    }
  }

  return NextResponse.json({ ok: true, actionId: id, status })
}
