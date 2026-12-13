import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { prisma } from '@/lib/prisma'
import { checkRateLimit } from '@/lib/rateLimit'
import {
  chargeOutcome,
  isStripeConfigured,
  syncPendingMeterEvents,
} from '@/lib/billing'
import { getRunUnlockReason } from '@/lib/booked/contactEscrow'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const rl = checkRateLimit(`unlock_contact:${userId}`, 25, 60_000)
  if (!rl.allowed) {
    return NextResponse.json({ error: 'Too many unlock requests. Slow down.' }, { status: 429 })
  }

  const { id } = await params
  const run = await prisma.agentRun.findUnique({
    where: { id },
    include: {
      agent: { select: { id: true, userId: true } },
      lead: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          company: true,
          headline: true,
          score: true,
          linkedinUrl: true,
        },
      },
      outcomes: { select: { type: true, status: true } },
    },
  })

  if (!run || run.agent.userId !== userId) {
    return NextResponse.json({ error: 'Agent run not found' }, { status: 404 })
  }

  const existingReason = getRunUnlockReason(run)
  if (existingReason) {
    return NextResponse.json({
      ok: true,
      alreadyUnlocked: true,
      unlockReason: existingReason,
      chargedCents: 0,
      lead: run.lead,
    })
  }

  const charged = await chargeOutcome(userId, run.id, 'contact_unlocked')
  if (!charged.ok) {
    return NextResponse.json(
      {
        error:
          'Insufficient prepaid credits to unlock raw contact PII ($1.50). Top up your Stripe Credit Grant first.',
        insufficient: true,
      },
      { status: 402 },
    )
  }

  const chargedCents = ('chargedCents' in charged ? charged.chargedCents : 0) ?? 0
  if (chargedCents > 0) {
    await Promise.all([
      prisma.bookedAgent.update({
        where: { id: run.agent.id },
        data: { totalSpent: { increment: chargedCents / 100 } },
      }),
      prisma.agentEvent.create({
        data: {
          agentRunId: run.id,
          type: 'contact_unlocked',
          payload: { chargedCents, source: 'contact_escrow_buyout' },
        },
      }),
    ])
  }

  // Sync unlocked contact into CRM Contacts so user can manage them directly
  const fullName = `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim()
  try {
    await prisma.contact.create({
      data: {
        userId,
        profileId: `unlocked-${run.lead.id}`,
        name: fullName || 'Unlocked Prospect',
        email: run.lead.email,
        company: run.lead.company,
        headline: run.lead.headline,
        linkedinUrl: run.lead.linkedinUrl,
        status: 'sent',
      },
    })
  } catch {
    // Ignore duplicate contact constraint
  }

  let meterSynced = false
  if (isStripeConfigured()) {
    const syncRes = await syncPendingMeterEvents().catch(() => null)
    meterSynced = Boolean(syncRes && syncRes.synced > 0)
  }

  return NextResponse.json({
    ok: true,
    alreadyUnlocked: 'duplicate' in charged && Boolean(charged.duplicate),
    unlockReason: 'paid_unlock',
    outcomeId: 'outcomeId' in charged ? charged.outcomeId : null,
    chargedCents,
    balanceAfterCents: 'balanceAfterCents' in charged ? charged.balanceAfterCents : null,
    meterSynced,
    lead: run.lead,
  })
}
