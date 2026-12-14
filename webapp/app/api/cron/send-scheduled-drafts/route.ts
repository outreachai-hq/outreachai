// Plan 8 — cron that promotes drafts whose scheduledFor has passed.
//
// On Vercel Hobby this runs daily (see vercel.json). Bearer-authenticated against
// CRON_SECRET. Walks rows where status IN (pending, edited) AND
// scheduledFor <= now, then defers each to internalApproveAndSend so the
// same lifecycle as user-clicked Approve & send applies.

import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { internalApproveAndSend, ApproveSendError } from '@/lib/drafts'

export const maxDuration = 60

async function hasLiveWhatsAppConnection(userId: string): Promise<boolean> {
  try {
    const { ensureUserWaOrg, sessions, getActiveWorkerStatus } = await import('@/lib/whatsapp')
    const org = await ensureUserWaOrg(userId)
    for (const s of sessions.values()) {
      if (s.orgId === org.id && s.state === 'connected' && s.sock) {
        return true
      }
    }
    const worker = await getActiveWorkerStatus()
    if (worker.online) {
      const readyPhone = await prisma.wa_phone.findFirst({
        where: { orgId: org.id, isReady: true },
        select: { phoneId: true },
      })
      if (readyPhone) return true
    }
    return false
  } catch {
    return false
  }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const now = new Date()
  const due = await prisma.draftMessage.findMany({
    where: {
      status:       { in: ['pending', 'edited'] },
      scheduledFor: { lte: now, not: null },
    },
    orderBy: { scheduledFor: 'asc' },
    take: 100,
  })

  let sent = 0, failed = 0, skipped = 0
  const waLiveCache = new Map<string, boolean>()

  for (const draft of due) {
    // Skip auto-marking scheduled WhatsApp drafts as `sent` in background cron when no live
    // Baileys socket/worker is connected — leave them `pending` for user 1-click `wa.me` send!
    if (draft.channel === 'whatsapp') {
      let isLive = waLiveCache.get(draft.userId)
      if (isLive === undefined) {
        isLive = await hasLiveWhatsAppConnection(draft.userId)
        waLiveCache.set(draft.userId, isLive)
      }
      if (!isLive) {
        skipped++
        continue
      }
    }

    // Mark approved up-front so a parallel manual approve-send 404s.
    const claimed = await prisma.draftMessage.updateMany({
      where: { id: draft.id, status: { in: ['pending', 'edited'] } },
      data:  { status: 'approved', approvedAt: now },
    })
    if (claimed.count === 0) continue

    try {
      await internalApproveAndSend({
        draft,
        userId: draft.userId,
        requireLiveWhatsAppSocket: draft.channel === 'whatsapp',
      })
      sent++
    } catch (err) {
      if (err instanceof ApproveSendError && err.status === 503 && draft.channel === 'whatsapp') {
        await prisma.draftMessage.update({
          where: { id: draft.id },
          data: { status: draft.status, approvedAt: null },
        }).catch(() => {})
        skipped++
        continue
      }
      // Roll status back; surface the error message on the row so the user
      // can see what happened in the queue UI.
      const errMsg = err instanceof ApproveSendError ? err.message : err instanceof Error ? err.message : String(err)
      await prisma.draftMessage.update({
        where: { id: draft.id },
        data:  { status: draft.status, approvedAt: null, aiPrompt: (draft.aiPrompt ?? '') + `\n[send error] ${errMsg}` },
      }).catch(() => {})
      failed++
    }
  }

  return NextResponse.json({ checked: due.length, sent, failed, skipped })
}
