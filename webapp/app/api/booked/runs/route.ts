import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import {
  applyContactEscrowToLead,
  getRunUnlockReason,
  getUnlockBuyoutPriceCents,
} from '@/lib/booked/contactEscrow'

type ChannelState = 'sent' | 'queued' | 'failed'

/**
 * Whether each run's lead got a WhatsApp message (sent from the row, or through the
 * agent's paced broadcast) and a LinkedIn connection request, for the row status chips.
 */
async function loadChannelStatus(userId: string, pairs: Array<{ runId: string; leadId: string }>) {
  const whatsapp = new Map<string, ChannelState>()
  const linkedin = new Map<string, ChannelState>()
  if (pairs.length === 0) return { whatsapp, linkedin }

  const leadIds = pairs.map((p) => p.leadId)
  const [sentEvents, recipients, actions] = await Promise.all([
    prisma.agentEvent
      .findMany({
        where: { agentRunId: { in: pairs.map((p) => p.runId) }, type: 'whatsapp_sent' },
        select: { agentRunId: true },
      })
      .catch(() => []),
    prisma.wa_broadcast_recipient
      .findMany({
        where: { leadId: { in: leadIds }, broadcast: { userId } },
        orderBy: { createdAt: 'desc' },
        select: { leadId: true, status: true },
      })
      .catch(() => []),
    prisma.linkedInAction
      .findMany({
        where: { userId, actionType: 'connection_request', leadId: { in: leadIds } },
        orderBy: { createdAt: 'desc' },
        select: { leadId: true, status: true },
      })
      .catch(() => []),
  ])

  const latestRecipient = new Map<string, string>()
  for (const r of recipients ?? []) {
    if (r.leadId && !latestRecipient.has(r.leadId)) latestRecipient.set(r.leadId, r.status)
  }
  const sentRunIds = new Set((sentEvents ?? []).map((e) => e.agentRunId))
  for (const { runId, leadId } of pairs) {
    const recipientStatus = latestRecipient.get(leadId)
    if (sentRunIds.has(runId) || recipientStatus === 'sent') whatsapp.set(runId, 'sent')
    else if (recipientStatus === 'pending') whatsapp.set(runId, 'queued')
    else if (recipientStatus) whatsapp.set(runId, 'failed')
  }

  for (const a of actions ?? []) {
    if (!a.leadId || linkedin.has(a.leadId)) continue
    linkedin.set(
      a.leadId,
      a.status === 'done' ? 'sent' : a.status === 'failed' ? 'failed' : 'queued',
    )
  }
  return { whatsapp, linkedin }
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const step = req.nextUrl.searchParams.get('step')
  const q = req.nextUrl.searchParams.get('q')?.trim() || ''

  const monthStart = new Date()
  monthStart.setUTCDate(1)
  monthStart.setUTCHours(0, 0, 0, 0)

  const [runs, monthlyUnlocks] = await Promise.all([
    prisma.agentRun.findMany({
      where: {
        agent: { userId },
        ...(step && step !== 'all' && { currentStep: step }),
        ...(q && {
          lead: {
            OR: [
              { firstName: { contains: q, mode: 'insensitive' } },
              { headline: { contains: q, mode: 'insensitive' } },
            ],
          },
        }),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        lead: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            linkedinUrl: true,
            company: true,
            headline: true,
            score: true,
          },
        },
        outcomes: {
          select: { type: true, status: true },
        },
        _count: { select: { events: true } },
      },
    }),
    prisma.outcome
      .count({
        where: {
          userId,
          type: 'contact_unlocked',
          status: 'charged',
          createdAt: { gte: monthStart },
        },
      })
      .catch(() => 0),
  ])

  const unlockPriceCents = getUnlockBuyoutPriceCents(monthlyUnlocks)
  const channels = await loadChannelStatus(
    userId,
    runs.map((r) => ({ runId: r.id, leadId: r.lead.id })),
  )

  const safeRuns = runs.map((run) => {
    const unlockReason = getRunUnlockReason(run)
    // PAYMENTS OFF: contacts are never locked
    // const unlocked = unlockReason !== null
    const unlocked = true
    const { outcomes: _outcomes, ...rest } = run
    void _outcomes
    return {
      ...rest,
      contactEscrowed: !unlocked,
      unlockReason,
      unlockPriceCents,
      channels: {
        email: Boolean(run.lastMessageId),
        whatsapp: channels.whatsapp.get(run.id) ?? null,
        linkedin: channels.linkedin.get(run.lead.id) ?? null,
      },
      lead: applyContactEscrowToLead(run.lead, unlocked),
    }
  })

  return NextResponse.json({ runs: safeRuns })
}
