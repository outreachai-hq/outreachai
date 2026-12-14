import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { Resend } from 'resend'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  createMagicEmailToken,
  hashMagicCode,
  upsertVerifiedEmailAccount,
  verifyMagicEmailToken,
} from '@/lib/email/magicToken'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function sanitizeAccount(acc: {
  id: string
  provider: string
  name: string
  email: string
  smtpHost: string | null
  smtpPort: number | null
  smtpUser: string | null
  imapHost: string | null
  isDefault: boolean
  dailyLimit: number
  signature: string | null
  warmupActive: boolean
}) {
  return {
    id: acc.id,
    provider: acc.provider,
    name: acc.name,
    email: acc.email,
    smtpHost: acc.smtpHost,
    smtpPort: acc.smtpPort,
    smtpUser: acc.smtpUser,
    imapHost: acc.imapHost,
    isDefault: acc.isDefault,
    dailyLimit: acc.dailyLimit,
    signature: acc.signature,
    warmupActive: acc.warmupActive,
  }
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const userId = session.user.id

  const body = await req.json().catch(() => ({}))
  const action = String(body?.action || '')

  if (action === 'instant_session_connect') {
    const reqEmail = String(body?.email || '').trim().toLowerCase()
    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    })
    const sessionEmail = (dbUser?.email || session.user.email || '').trim().toLowerCase()

    if (!reqEmail || !EMAIL_RE.test(reqEmail) || reqEmail !== sessionEmail) {
      return NextResponse.json(
        { error: 'For a different email address, please verify via the 1-click email link.' },
        { status: 400 },
      )
    }

    const senderName = String(body?.name || '').trim() || dbUser?.name || session.user.name || ''
    const account = await upsertVerifiedEmailAccount({
      userId,
      email: reqEmail,
      name: senderName,
    })

    return NextResponse.json(
      { account: sanitizeAccount(account), warning: null },
      { status: 201 },
    )
  }

  if (action === 'send_link') {
    const reqEmail = String(body?.email || '').trim().toLowerCase()
    if (!EMAIL_RE.test(reqEmail)) {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 })
    }

    if (!process.env.RESEND_API_KEY) {
      return NextResponse.json(
        { error: 'Verification link email service is not configured on this server. Use App Password / SMTP instead.' },
        { status: 503 },
      )
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    })
    const senderName =
      String(body?.name || '').trim() ||
      dbUser?.name ||
      session.user.name ||
      reqEmail.split('@')[0]

    const code = String(crypto.randomInt(100000, 999999))
    const token = createMagicEmailToken({
      userId,
      email: reqEmail,
      name: senderName,
      code,
    })

    const origin =
      process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
      (req.nextUrl ?? new URL(req.url)).origin
    const rawReturn = typeof body?.returnTo === 'string' && body.returnTo.startsWith('/') ? body.returnTo : '/onboarding'
    const magicUrl = `${origin}/api/email-accounts/magic-verify?token=${encodeURIComponent(token)}&returnTo=${encodeURIComponent(rawReturn)}`

    try {
      const resend = new Resend(process.env.RESEND_API_KEY)
      await resend.emails.send({
        from: 'OutReachAI <noreply@outreachai.in>',
        to: reqEmail,
        subject: `Connect ${reqEmail} to OutReachAI (Code: ${code})`,
        text: `Click this link to connect ${reqEmail} to OutReachAI (no password needed):\n\n${magicUrl}\n\nOr enter this 6-digit verification code on screen: ${code}\n\nExpires in 15 minutes.`,
        html: `
          <div style="font-family:system-ui,-apple-system,sans-serif;max-width:520px;margin:0 auto;padding:28px;border:1px solid #e5e7eb;border-radius:16px;color:#111827;">
            <h2 style="margin:0 0 8px;font-size:20px;">Connect your email to OutReachAI</h2>
            <p style="margin:0 0 20px;font-size:14px;color:#4b5563;line-height:1.5;">
              Click the button below to instantly connect <strong>${reqEmail}</strong> — no App Password or SMTP setup needed.
            </p>
            <p style="margin:0 0 24px;">
              <a href="${magicUrl}" style="display:inline-block;padding:12px 24px;background:#059669;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:14px;">
                ✅ Connect ${reqEmail} Now
              </a>
            </p>
            <p style="margin:0 0 8px;font-size:13px;color:#6b7280;">Or enter this 6-digit verification code in OutReachAI:</p>
            <div style="font-family:monospace;font-size:26px;font-weight:800;letter-spacing:6px;padding:12px 16px;background:#f3f4f6;border-radius:10px;display:inline-block;color:#111827;">
              ${code}
            </div>
            <p style="margin:20px 0 0;font-size:12px;color:#9ca3af;">This link &amp; code expire in 15 minutes.</p>
          </div>
        `,
      })
    } catch (err) {
      return NextResponse.json(
        { error: `Could not send verification email: ${err instanceof Error ? err.message : 'Send failed'}` },
        { status: 502 },
      )
    }

    return NextResponse.json({
      ok: true,
      email: reqEmail,
      challengeToken: token,
    })
  }

  if (action === 'verify_code') {
    const challengeToken = String(body?.challengeToken || '')
    const code = String(body?.code || '').trim()
    const payload = verifyMagicEmailToken(challengeToken)

    if (!payload || payload.userId !== userId) {
      return NextResponse.json(
        { error: 'Verification link expired or invalid. Please send a new code.' },
        { status: 400 },
      )
    }

    if (!code || hashMagicCode(code) !== payload.codeHash) {
      return NextResponse.json(
        { error: 'Incorrect 6-digit code. Please check your inbox and try again.' },
        { status: 400 },
      )
    }

    const account = await upsertVerifiedEmailAccount({
      userId: payload.userId,
      email: payload.email,
      name: payload.name,
    })

    return NextResponse.json(
      { account: sanitizeAccount(account), warning: null },
      { status: 201 },
    )
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
}
