import { prisma } from '@/lib/prisma'
import {
  buildWaMeUrl,
  normalizeWhatsAppDigits,
  recordManualWaMeSend,
  sendWhatsAppSmart,
} from './sendHelper'
import { ensureUserWaOrg } from './whatsappService'

function renderTemplate(
  template: string,
  vars: {
    firstName?: string | null
    lastName?: string | null
    company?: string | null
    headline?: string | null
  },
): string {
  const fullName = `${vars.firstName ?? ''} ${vars.lastName ?? ''}`.trim()
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, vars.firstName || 'there')
    .replace(/\{\{\s*lastName\s*\}\}/gi, vars.lastName || '')
    .replace(/\{\{\s*name\s*\}\}/gi, fullName || 'there')
    .replace(/\{\{\s*company\s*\}\}/gi, vars.company || 'your team')
    .replace(/\{\{\s*headline\s*\}\}/gi, vars.headline || '')
    .trim()
}

export interface CreateBroadcastInput {
  userId: string
  name: string
  templateBody: string
  mediaUrl?: string | null
  mediaType?: string | null
  mediaFilename?: string | null
  leadListId?: string | null
  manualPhones?: Array<{
    phone: string
    firstName?: string
    lastName?: string
    company?: string
  }>
  dailyCap?: number
  minJitterSec?: number
  maxJitterSec?: number
}

class WaBroadcastService {
  async listBroadcasts(userId: string) {
    const broadcasts = await prisma.wa_broadcast.findMany({
      where: { userId },
      include: {
        recipients: {
          orderBy: { scheduledAt: 'asc' },
          take: 50,
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    })

    return broadcasts.map((b) => {
      const nextPending = b.recipients.find((r) => r.status === 'pending') ?? null
      return {
        ...b,
        nextPending: nextPending
          ? {
              id: nextPending.id,
              phone: nextPending.phone,
              recipientName: nextPending.recipientName,
              company: nextPending.company,
              renderedMessage: nextPending.renderedMessage,
              scheduledAt: nextPending.scheduledAt.toISOString(),
              waMeUrl: buildWaMeUrl(nextPending.phone, nextPending.renderedMessage, {
                mediaUrl: b.mediaUrl,
                mediaType: b.mediaType,
                mediaFilename: b.mediaFilename,
              }),
            }
          : null,
      }
    })
  }

  async createBroadcast(input: CreateBroadcastInput) {
    const org = await ensureUserWaOrg(input.userId)
    const dailyCap = Math.min(500, Math.max(1, Number(input.dailyCap || 50)))
    const minJitterSec = Math.max(5, Number(input.minJitterSec || 20))
    const maxJitterSec = Math.max(minJitterSec, Number(input.maxJitterSec || 45))

    const rawCandidates: Array<{
      leadId?: string | null
      phone: string | null
      firstName?: string | null
      lastName?: string | null
      company?: string | null
      headline?: string | null
      unsubscribed?: boolean
    }> = []

    if (input.leadListId) {
      const leads = await prisma.lead.findMany({
        where: { leadListId: input.leadListId, leadList: { userId: input.userId } },
        select: {
          id: true,
          phone: true,
          firstName: true,
          lastName: true,
          company: true,
          headline: true,
          status: true,
        },
      })
      for (const l of leads) {
        rawCandidates.push({
          leadId: l.id,
          phone: l.phone,
          firstName: l.firstName,
          lastName: l.lastName,
          company: l.company,
          headline: l.headline,
          unsubscribed: l.status === 'unsubscribed',
        })
      }
    }

    if (Array.isArray(input.manualPhones)) {
      for (const m of input.manualPhones) {
        rawCandidates.push({
          phone: m.phone,
          firstName: m.firstName,
          lastName: m.lastName,
          company: m.company,
        })
      }
    }

    const seenPhones = new Set<string>()
    const validRows: Array<{
      leadId: string | null
      phone: string
      recipientName: string | null
      company: string | null
      renderedMessage: string
      scheduledAt: Date
      status: string
      error: string | null
    }> = []

    let skippedCount = 0
    let cursorMs = Date.now()
    let sentInCurrentDayBucket = 0

    for (const c of rawCandidates) {
      const digits = normalizeWhatsAppDigits(c.phone)
      if (!digits || seenPhones.has(digits)) {
        skippedCount++
        continue
      }
      seenPhones.add(digits)

      if (c.unsubscribed) {
        skippedCount++
        continue
      }

      if (sentInCurrentDayBucket >= dailyCap) {
        // Roll remaining recipients into the next 24h anti-ban window
        cursorMs += 24 * 3600_000
        sentInCurrentDayBucket = 0
      }

      const jitterSec =
        minJitterSec + Math.floor(Math.random() * (maxJitterSec - minJitterSec + 1))
      if (validRows.length > 0) {
        cursorMs += jitterSec * 1000
      }
      sentInCurrentDayBucket++

      const fullName = `${c.firstName ?? ''} ${c.lastName ?? ''}`.trim() || null
      validRows.push({
        leadId: c.leadId ?? null,
        phone: digits,
        recipientName: fullName,
        company: c.company ?? null,
        renderedMessage: renderTemplate(input.templateBody, c),
        scheduledAt: new Date(cursorMs),
        status: 'pending',
        error: null,
      })
    }

    if (validRows.length === 0) {
      throw new Error(
        'No valid WhatsApp numbers found in selection (provide 7–15 digit phone numbers with country code).',
      )
    }

    const broadcast = await prisma.wa_broadcast.create({
      data: {
        orgId: org.id,
        userId: input.userId,
        name: input.name.trim() || 'WhatsApp Broadcast',
        leadListId: input.leadListId || null,
        templateBody: input.templateBody,
        mediaUrl: input.mediaUrl || null,
        mediaType: input.mediaType || null,
        mediaFilename: input.mediaFilename || null,
        dailyCap,
        minJitterSec,
        maxJitterSec,
        status: 'active',
        totalRecipients: validRows.length,
        skippedCount,
        recipients: {
          create: validRows,
        },
      },
      include: {
        recipients: { orderBy: { scheduledAt: 'asc' }, take: 50 },
      },
    })

    return broadcast
  }

  async markRecipientSentViaWaMe(recipientId: string, userId: string) {
    const rec = await prisma.wa_broadcast_recipient.findFirst({
      where: { id: recipientId, broadcast: { userId } },
      include: { broadcast: true },
    })
    if (!rec) throw new Error('Broadcast recipient not found')

    if (rec.status !== 'sent') {
      await recordManualWaMeSend({
        userId,
        toPhone: rec.phone,
        leadName: rec.recipientName,
        message: rec.renderedMessage,
        mediaUrl: rec.broadcast.mediaUrl,
        mediaType: rec.broadcast.mediaType,
        mediaFilename: rec.broadcast.mediaFilename,
      })

      await prisma.$transaction([
        prisma.wa_broadcast_recipient.update({
          where: { id: rec.id },
          data: { status: 'sent', sentAt: new Date(), error: null },
        }),
        prisma.wa_broadcast.update({
          where: { id: rec.broadcastId },
          data: { sentCount: { increment: 1 } },
        }),
      ])

      const remaining = await prisma.wa_broadcast_recipient.count({
        where: { broadcastId: rec.broadcastId, status: 'pending' },
      })
      if (remaining === 0) {
        await prisma.wa_broadcast.update({
          where: { id: rec.broadcastId },
          data: { status: 'completed' },
        })
      }
    }

    return { ok: true, recipientId: rec.id }
  }

  async processDueRecipients(limit = 20) {
    const now = new Date()
    const due = await prisma.wa_broadcast_recipient.findMany({
      where: {
        status: 'pending',
        scheduledAt: { lte: now },
        broadcast: { status: 'active' },
      },
      include: { broadcast: true },
      orderBy: { scheduledAt: 'asc' },
      take: limit,
    })

    let sent = 0
    let deferred = 0

    for (const r of due) {
      // Enforce daily per-user broadcast cap
      const dayAgo = new Date(Date.now() - 24 * 3600_000)
      const sentLast24h = await prisma.wa_broadcast_recipient.count({
        where: {
          broadcast: { userId: r.broadcast.userId },
          status: 'sent',
          sentAt: { gte: dayAgo },
        },
      })
      if (sentLast24h >= r.broadcast.dailyCap) {
        deferred++
        continue
      }

      const res = await sendWhatsAppSmart({
        userId: r.broadcast.userId,
        toPhone: r.phone,
        message: r.renderedMessage,
        mediaUrl: r.broadcast.mediaUrl,
        mediaType: r.broadcast.mediaType,
        mediaFilename: r.broadcast.mediaFilename,
      }).catch(() => null)

      if (res?.ok) {
        await prisma.$transaction([
          prisma.wa_broadcast_recipient.update({
            where: { id: r.id },
            data: { status: 'sent', sentAt: new Date(), error: null },
          }),
          prisma.wa_broadcast.update({
            where: { id: r.broadcastId },
            data: { sentCount: { increment: 1 } },
          }),
        ])
        const remaining = await prisma.wa_broadcast_recipient.count({
          where: { broadcastId: r.broadcastId, status: 'pending' },
        })
        if (remaining === 0) {
          await prisma.wa_broadcast.update({
            where: { id: r.broadcastId },
            data: { status: 'completed' },
          })
        }
        sent++
      } else {
        // Leave pending for 1-Click Sequential Queue when no QR socket is connected
        deferred++
      }
    }

    return { processed: due.length, sent, deferred }
  }

  async deleteBroadcast(broadcastId: string, userId: string) {
    await prisma.wa_broadcast.deleteMany({
      where: { id: broadcastId, userId },
    })
    return { ok: true }
  }
}

export const waBroadcastService = new WaBroadcastService()
export default waBroadcastService
