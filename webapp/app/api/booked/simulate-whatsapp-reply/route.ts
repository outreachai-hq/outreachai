import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ensureUserWaOrg, persistWaMessageRecord } from '@/lib/whatsapp'
import { normalizeWhatsAppDigits } from '@/lib/whatsapp/sendHelper'
import { handleInboundWhatsAppMessage } from '@/lib/booked/whatsappReplyHandler'

export const dynamic = 'force-dynamic'

/**
 * POST /api/booked/simulate-whatsapp-reply
 * Body: { runId: string, replyText?: string, phone?: string }
 * Simulates (or ingests) an inbound prospect WhatsApp reply for a Booked AgentRun,
 * persisting the inbound WhatsApp message, running AI classification, firing the
 * $2.00 `positive_reply` Stripe Billing meter on interested replies, and generating/sending
 * the autonomous booking-link response.
 */
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const userId = session.user.id

  const body = await req.json().catch(() => ({}))
  const runId = String(body.runId || '').trim()
  const replyText = String(
    body.replyText || 'Yes, sounds very interesting! Send over your calendar link for Tuesday.',
  ).trim()

  if (!runId) {
    return NextResponse.json({ error: 'runId is required' }, { status: 400 })
  }

  const run = await prisma.agentRun.findFirst({
    where: { id: runId, agent: { userId } },
    include: { lead: true, agent: true },
  })
  if (!run) {
    return NextResponse.json({ error: 'AgentRun not found' }, { status: 404 })
  }

  const digits =
    normalizeWhatsAppDigits(body.phone || run.lead.phone) || '919876543210'

  // Ensure lead has phone persisted + run is active in waiting_reply if needed so simulation works seamlessly
  if (!run.lead.phone) {
    await prisma.lead
      .update({
        where: { id: run.leadId },
        data: { phone: digits },
      })
      .catch(() => {})
  }
  if (run.status !== 'active' || run.currentStep === 'meeting_verified') {
    await prisma.agentRun
      .update({
        where: { id: run.id },
        data: { status: 'active', currentStep: 'waiting_reply' },
      })
      .catch(() => {})
  }

  const org = await ensureUserWaOrg(userId)
  const msgId = `sim_in_${Date.now()}`
  await persistWaMessageRecord({
    unique_id: msgId,
    message_id: msgId,
    chat_id: `${digits}@s.whatsapp.net`,
    org_id: org.id,
    org_phone: 'inbound',
    sender_phone: `${digits}@s.whatsapp.net`,
    sender_name: `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim(),
    body: replyText,
    message_type: 'chat',
    duration: null,
    timestamp: new Date().toISOString(),
    media_path: null,
    is_deleted: false,
    from_me: false,
    fromMe: false,
    ack: 2,
  })

  const result = await handleInboundWhatsAppMessage({
    userId,
    fromPhone: digits,
    body: replyText,
    orgId: org.id,
  })

  const outcome = await prisma.outcome.findFirst({
    where: { agentRunId: run.id, type: 'positive_reply' },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json({
    ok: true,
    ...result,
    meteredOutcome: outcome
      ? {
          id: outcome.id,
          type: outcome.type,
          amountCents: outcome.amountCents,
          status: outcome.status,
        }
      : null,
  })
}
