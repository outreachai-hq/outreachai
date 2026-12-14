import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  ensureUserWaOrg,
  persistWaMessageRecord,
  storeMediaAsset,
  transcribeInboundVoiceNote,
} from '@/lib/whatsapp'
import { normalizeWhatsAppDigits } from '@/lib/whatsapp/sendHelper'
import { handleInboundWhatsAppMessage } from '@/lib/booked/whatsappReplyHandler'

export const dynamic = 'force-dynamic'

/**
 * POST /api/booked/simulate-whatsapp-reply
 * Body: { runId: string, replyText?: string, phone?: string, audioBase64?: string, audioMimeType?: string }
 * Simulates (or ingests) an inbound prospect WhatsApp text or PTT voice-note reply for a Booked AgentRun,
 * storing inbound audio in Media Vault, auto-transcribing voice notes, running AI classification,
 * firing the $2.00 `positive_reply` Stripe Billing meter on interested replies, and generating/sending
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
  const rawAudioB64 =
    typeof body.audioBase64 === 'string'
      ? body.audioBase64.replace(/^data:[^;]+;base64,/, '').trim()
      : ''
  const audioMimeType =
    typeof body.audioMimeType === 'string' && body.audioMimeType.trim()
      ? body.audioMimeType.trim()
      : 'audio/ogg'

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

  const rawBodyPhone = typeof body.phone === 'string' ? body.phone.trim() : ''
  const bodyDigits = rawBodyPhone ? normalizeWhatsAppDigits(rawBodyPhone) : null
  const leadDigits = normalizeWhatsAppDigits(run.lead.phone)
  const digits = bodyDigits || leadDigits || '919876543210'

  const phoneMatchesLead =
    !rawBodyPhone ||
    Boolean(
      bodyDigits &&
        leadDigits &&
        (bodyDigits === leadDigits || bodyDigits.slice(-10) === leadDigits.slice(-10)),
    )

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
  let inboundMediaUrl: string | null = null
  let replyText = String(body.replyText || '').trim()
  let transcribedVoice: string | null = null

  if (rawAudioB64) {
    const audioBuf = Buffer.from(rawAudioB64, 'base64')
    transcribedVoice = await transcribeInboundVoiceNote(audioBuf, audioMimeType)
    const fallbackTranscript =
      transcribedVoice ||
      replyText ||
      'Yes, heard your note — send over your calendar link for Tuesday!'
    const stored = await storeMediaAsset({
      orgId: org.id,
      direction: 'inbound',
      mediaType: 'ptt',
      fileName: `inbound-voice-${Date.now()}.ogg`,
      mimeType: audioMimeType,
      buffer: audioBuf,
      transcript: fallbackTranscript,
      originHint: req.nextUrl.origin,
    })
    inboundMediaUrl = stored.publicUrl
    replyText = fallbackTranscript
  } else if (!replyText) {
    replyText = 'Yes, sounds very interesting! Send over your calendar link for Tuesday.'
  }

  const resolvedSenderName = phoneMatchesLead
    ? `${run.lead.firstName} ${run.lead.lastName ?? ''}`.trim()
    : typeof body.senderName === 'string' && body.senderName.trim()
      ? body.senderName.trim()
      : null

  const msgId = `sim_in_${Date.now()}`
  await persistWaMessageRecord({
    unique_id: msgId,
    message_id: msgId,
    chat_id: `${digits}@s.whatsapp.net`,
    org_id: org.id,
    org_phone: 'inbound',
    sender_phone: `${digits}@s.whatsapp.net`,
    sender_name: resolvedSenderName,
    body: replyText,
    message_type: inboundMediaUrl ? 'ptt' : 'chat',
    duration: null,
    timestamp: new Date().toISOString(),
    media_path: inboundMediaUrl,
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
    inboundMediaUrl,
    transcript: rawAudioB64 ? replyText : null,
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
