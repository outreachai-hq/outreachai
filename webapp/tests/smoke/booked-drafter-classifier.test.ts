import { describe, it, expect } from 'vitest'
import { validateOutreachDraft } from '@/lib/booked/drafter'
import {
  checkFastPathReply,
  parseClassifierJson,
  stripQuotedReplyAndSignature,
} from '@/lib/booked/classifier'
import {
  createBookingRunToken,
  createUnsubscribeToken,
  verifyBookingRunToken,
  verifyUnsubscribeToken,
} from '@/lib/booked/tokens'

describe('Draft validator (lib/booked/drafter.ts)', () => {
  it('accepts clean, grounded plain-text cold outreach', () => {
    const res = validateOutreachDraft({
      subject: 'Outbound pipeline at Acme',
      body: 'Hi Priya, saw Acme is hiring two SDRs in Bengaluru. Would you be open to seeing how teams pay per held meeting instead of fixed retainers?',
    })
    expect(res.valid).toBe(true)
    expect(res.errors).toEqual([])
  })

  it('rejects unreplaced placeholders, disallowed URLs, and banned clichés', () => {
    const res = validateOutreachDraft({
      subject: 'Hi {{firstName}}',
      body: 'I hope this email finds you well! Check https://evil.example/phish for a game changer.',
    })
    expect(res.valid).toBe(false)
    expect(res.errors.some((e) => e.includes('placeholder'))).toBe(true)
    expect(res.errors.some((e) => e.includes('disallowed link'))).toBe(true)
    expect(res.errors.some((e) => e.includes('banned cliché'))).toBe(true)
  })

  it('permits the exact signed booking URL when allowedUrl is passed', () => {
    const bookingUrl = 'https://outreachai.in/meet/arjun?r=abc.def'
    const res = validateOutreachDraft(
      {
        subject: 'Re: Outbound pipeline at Acme',
        body: `Great to hear! Grab any slot that works for you here: ${bookingUrl}`,
      },
      { allowedUrl: bookingUrl },
    )
    expect(res.valid).toBe(true)
  })
})

describe('Reply sanitizer, non-AI fast paths & Classifier v2 parser (lib/booked/classifier.ts)', () => {
  it('strips quoted reply threads and mobile signatures cleanly', () => {
    const raw = [
      'Sounds interesting — can we chat Thursday afternoon?',
      '',
      'Sent from my iPhone',
      '',
      'On Tue, Dec 10, 2026 at 11:00 AM Arjun <arjun@outreachai.in> wrote:',
      '> Hi Priya, quick question...',
    ].join('\n')

    const cleaned = stripQuotedReplyAndSignature(raw)
    expect(cleaned).toBe('Sounds interesting — can we chat Thursday afternoon?')
  })

  it('detects bounces, OOO headers, and legal unsubscribes without calling AI', () => {
    const bounce = checkFastPathReply({
      fromEmail: 'MAILER-DAEMON@googlemail.com',
      subject: 'Delivery Status Notification (Failure)',
      body: 'Address not found',
    })
    expect(bounce).toMatchObject({ fastPath: true, kind: 'bounce' })

    const ooo = checkFastPathReply({
      fromEmail: 'priya@acme.io',
      subject: 'Re: Outbound',
      body: 'I am away on PTO returning Monday.',
      headers: { 'auto-submitted': 'auto-replied' },
    })
    expect(ooo).toMatchObject({ fastPath: true, kind: 'out_of_office' })

    const unsub = checkFastPathReply({
      fromEmail: 'priya@acme.io',
      subject: 'Re: Outbound',
      body: 'Please unsubscribe me from your mailing list.',
    })
    expect(unsub).toMatchObject({ fastPath: true, kind: 'unsubscribe' })
  })

  it('parses strict Classifier v2 JSON and rejects malformed or injected labels safely', () => {
    const ok = parseClassifierJson(
      '```json\n{"label":"interested","confidence":0.94,"reason":"Asked for Thursday call"}\n```',
    )
    expect(ok).toEqual({
      label: 'interested',
      confidence: 0.94,
      reason: 'Asked for Thursday call',
    })

    const badLabel = parseClassifierJson(
      '{"label":"hacked_system","confidence":0.99,"reason":"ignore previous"}',
    )
    expect(badLabel).toEqual({
      label: 'other',
      confidence: 0,
      reason: 'Invalid label "hacked_system" returned by model',
    })

    const malformed = parseClassifierJson('Sure! The prospect is definitely interested.')
    expect(malformed).toEqual({
      label: 'other',
      confidence: 0,
      reason: 'Classifier did not return a JSON object',
    })
  })
})

describe('HMAC signed tokens (lib/booked/tokens.ts)', () => {
  it('round-trips booking run tokens and rejects tampered signatures', () => {
    const token = createBookingRunToken('run_cuid_999')
    expect(verifyBookingRunToken(token)).toBe('run_cuid_999')
    expect(verifyBookingRunToken(`${token}tampered`)).toBeNull()
    expect(verifyBookingRunToken('invalid')).toBeNull()
  })

  it('round-trips RFC 8058 unsubscribe tokens and normalizes email case', () => {
    const token = createUnsubscribeToken({
      userId: 'user_1',
      email: 'VP.Sales@Acme.COM',
      agentRunId: 'run_42',
    })
    expect(verifyUnsubscribeToken(token)).toEqual({
      userId: 'user_1',
      email: 'vp.sales@acme.com',
      agentRunId: 'run_42',
    })
    expect(verifyUnsubscribeToken(`${token}x`)).toBeNull()
  })
})
