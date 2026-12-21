import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { prisma } from '@/lib/prisma'
import { executeWaScheduledJob } from '@/lib/queues/whatsapp.worker'
import {
  buildWaMeUrl,
  ensureUserWaOrg,
  getMediaAssetByToken,
  getWorkerClusterStatus,
  MAX_MEDIA_VAULT_BYTES,
  MediaVaultTooLargeError,
  normalizeWhatsAppDigits,
  recordManualWaMeSend,
  recordWhatsAppOptOut,
  resolvePublicAppUrl,
  resolveWaOrgFromRequest,
  sendWhatsAppSmart,
  sessionService,
  smEvents,
  storeMediaAsset,
  UnsafeOutboundUrlError,
  whatsappService,
} from '@/lib/whatsapp'
import type { BroadcastControlAction } from '@/lib/whatsapp/broadcastService'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const VAULT_CSP_HEADER =
  "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"

function isSafeInlineVaultMime(rawMime: string | null | undefined): boolean {
  const base = (rawMime || '').split(';')[0].trim().toLowerCase()
  if (!base) return false
  if (
    base === 'image/png' ||
    base === 'image/jpeg' ||
    base === 'image/webp' ||
    base === 'image/gif' ||
    base === 'video/mp4' ||
    base === 'application/pdf'
  ) {
    return true
  }
  return base.startsWith('audio/')
}

function ok<T>(data: T, status = 200, message = 'Success') {
  return NextResponse.json({ success: true, data, message }, { status })
}

function fail(message: string, status = 400) {
  return NextResponse.json({ success: false, message }, { status })
}

function getPhoneParam(req: NextRequest): string | null {
  return (
    req.headers.get('x-phone')?.trim() ||
    req.nextUrl.searchParams.get('phone')?.trim() ||
    req.nextUrl.searchParams.get('org_phone')?.trim() ||
    null
  )
}

async function handleRequest(
  req: NextRequest,
  ctx: { params: Promise<{ slug?: string[] }> },
): Promise<Response> {
  try {
    const { slug = [] } = await ctx.params
    const route = '/' + slug.join('/')
    const method = req.method.toUpperCase()

    // ── 0. Public Capability-Token Media Vault Serving (/media/:id/:token) ─────
    if ((method === 'GET' || method === 'HEAD') && slug[0] === 'media' && slug[1] && slug[2]) {
      const asset = await getMediaAssetByToken(slug[1], slug[2])
      if (!asset) return fail('Media asset not found', 404)
      const buf = Buffer.from(asset.dataBase64, 'base64')
      const safeFileName = (asset.fileName || 'download').replace(/["\\\r\n]/g, '_')
      const disposition = isSafeInlineVaultMime(asset.mimeType) ? 'inline' : 'attachment'
      const headers: Record<string, string> = {
        'Content-Type': asset.mimeType || 'application/octet-stream',
        'Content-Length': String(buf.byteLength),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Security-Policy': VAULT_CSP_HEADER,
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${disposition}; filename="${safeFileName}"`,
      }
      if (method === 'HEAD') {
        return new NextResponse(null, { status: 200, headers })
      }
      return new NextResponse(new Uint8Array(buf), { status: 200, headers })
    }

    // Lazy bootstrap embedded Baileys sessions on first Node server request (skipped when 24/7 worker is online)
    void sessionService.bootstrap().catch(() => {})

    // ── 1. Public Health Check ─────────────────────────────────────────────────
    if (method === 'GET' && route === '/health') {
      const [all, workerStatus] = await Promise.all([
        Promise.resolve(sessionService.getAllPhones()),
        getWorkerClusterStatus(),
      ])
      const connected = workerStatus.online
        ? workerStatus.totalConnectedPhones || workerStatus.worker?.connectedPhones || 0
        : all.filter((p) => p.is_ready).length
      return NextResponse.json({
        status: 'healthy',
        phones_total: Math.max(all.length, connected),
        phones_connected: connected,
        worker_online: workerStatus.online,
        worker_mode: workerStatus.mode,
        memory_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        uptime_s: Math.round(process.uptime()),
      })
    }

    // ── 2. Authenticate via Bearer / x-api-key OR Logged-In Session ────────────
    const isSse = method === 'GET' && route === '/api/events'
    const resolved = await resolveWaOrgFromRequest(req, { allowQueryToken: isSse })
    if (!resolved) {
      return fail('WhatsApp API key or active user session required', 401)
    }
    const { org, userId } = resolved
    const orgId = org.id

    // ── Worker Heartbeat Status & Aliases (/worker-status, /api/workers, /v1/workers) ─
    if (
      method === 'GET' &&
      (route === '/worker-status' || route === '/api/workers' || route === '/v1/workers')
    ) {
      const workerStatus = await getWorkerClusterStatus()
      return ok(workerStatus)
    }

    // ── Media Vault List, Delete & Upload (413 Guard) ────────────────────────
    if (method === 'GET' && route === '/media') {
      const rows = await prisma.wa_media_asset.findMany({
        where: { orgId },
        select: {
          id: true,
          accessToken: true,
          direction: true,
          mediaType: true,
          fileName: true,
          mimeType: true,
          sizeBytes: true,
          durationSec: true,
          transcript: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 40,
      })
      const base = resolvePublicAppUrl(req.nextUrl.origin)
      return ok(
        rows.map((r) => ({
          ...r,
          publicUrl: `${base}/api/v2/wa/media/${r.id}/${r.accessToken}`,
        })),
      )
    }

    if (method === 'DELETE' && slug[0] === 'media' && slug[1] && slug.length === 2) {
      const id = decodeURIComponent(slug[1])
      const deleted = await prisma.wa_media_asset.deleteMany({
        where: { id, orgId: resolved.org.id },
      })
      return ok({ success: true, deleted: deleted.count })
    }

    if (method === 'POST' && route === '/media/upload') {
      const contentType = req.headers.get('content-type') || ''
      let buffer: Buffer
      let fileName: string | null = null
      let mimeType: string | null = null
      let mediaType: string | null = null
      let durationSec: number | null = null

      if (contentType.includes('multipart/form-data')) {
        const form = await req.formData()
        const file = form.get('file')
        if (!file || typeof file === 'string') {
          return fail('Multipart field "file" is required', 400)
        }
        if (typeof file.size === 'number' && file.size > MAX_MEDIA_VAULT_BYTES) {
          return fail(
            'Media file exceeds 4 MB vault limit (use an external URL for larger files)',
            413,
          )
        }
        const ab = await file.arrayBuffer()
        buffer = Buffer.from(ab)
        fileName = file.name || null
        mimeType = file.type || 'application/octet-stream'
        const mt = form.get('mediaType')
        if (typeof mt === 'string' && mt) mediaType = mt
        const dur = form.get('durationSec')
        if (typeof dur === 'string' && dur) durationSec = Number(dur) || null
      } else {
        const body = await req.json().catch(() => ({}))
        const rawB64 = String(body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '')
        if (!rawB64) return fail('dataBase64 is required', 400)
        buffer = Buffer.from(rawB64, 'base64')
        fileName = typeof body.fileName === 'string' ? body.fileName : null
        mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'application/octet-stream'
        mediaType = typeof body.mediaType === 'string' ? body.mediaType : null
        durationSec = typeof body.durationSec === 'number' ? body.durationSec : null
      }

      if (buffer.byteLength > MAX_MEDIA_VAULT_BYTES) {
        return fail(
          'Media file exceeds 4 MB vault limit (use an external URL for larger files)',
          413,
        )
      }

      const stored = await storeMediaAsset({
        orgId,
        direction: 'outbound',
        mediaType,
        fileName,
        mimeType,
        buffer,
        durationSec,
        originHint: req.nextUrl.origin,
      })
      return ok(stored, 201, 'Media uploaded to vault')
    }

    // ── Smart Send & Manual wa.me Recorder (for OutreachAI UI & Booked) ──────
    if (method === 'POST' && route === '/smart-send') {
      const body = await req.json().catch(() => ({}))
      const toPhone = String(body.toPhone || body.phone || body.chat_id || '').trim()
      const message = String(body.message || '').trim()
      const mediaUrl = typeof body.mediaUrl === 'string' && body.mediaUrl.trim() ? body.mediaUrl.trim() : null
      const mediaType = typeof body.mediaType === 'string' && body.mediaType.trim() ? body.mediaType.trim() : null
      const mediaFilename =
        typeof body.mediaFilename === 'string' && body.mediaFilename.trim()
          ? body.mediaFilename.trim()
          : null
      const durationSec =
        typeof body.durationSec === 'number'
          ? body.durationSec
          : typeof body.duration === 'number'
            ? body.duration
            : null

      if (!toPhone || (!message && !mediaUrl)) {
        return fail('toPhone and message (or mediaUrl) are required', 400)
      }

      const targetUserId = userId || org.userId
      if (!targetUserId) {
        const direct = mediaUrl
          ? await sessionService.sendMedia(
              getPhoneParam(req) || 'default',
              toPhone,
              mediaType || 'document',
              mediaUrl,
              message,
              mediaFilename || undefined,
              orgId,
              durationSec,
            )
          : await sessionService.sendMessage(
              getPhoneParam(req) || 'default',
              toPhone,
              message,
              orgId,
            )
        return ok({ ok: true, mode: 'baileys_embedded', messageId: direct.message_id })
      }
      const res = await sendWhatsAppSmart({
        userId: targetUserId,
        toPhone,
        message,
        quotedMsgId: typeof body.quotedMsgId === 'string' ? body.quotedMsgId : undefined,
        mediaUrl,
        mediaType,
        mediaFilename,
        durationSec,
        bypassOptOut: body.bypassOptOut === true,
      })
      return ok(res)
    }

    if (method === 'POST' && route === '/record-manual-send') {
      const body = await req.json().catch(() => ({}))
      const targetUserId = userId || org.userId
      if (!targetUserId) return fail('User context required', 400)
      const durationSec =
        typeof body.durationSec === 'number'
          ? body.durationSec
          : typeof body.duration === 'number'
            ? body.duration
            : null
      const res = await recordManualWaMeSend({
        userId: targetUserId,
        toPhone: String(body.toPhone || ''),
        leadName: typeof body.leadName === 'string' ? body.leadName : null,
        message: String(body.message || ''),
        mediaUrl: typeof body.mediaUrl === 'string' ? body.mediaUrl : null,
        mediaType: typeof body.mediaType === 'string' ? body.mediaType : null,
        mediaFilename: typeof body.mediaFilename === 'string' ? body.mediaFilename : null,
        durationSec,
      })
      return ok(res, 201)
    }

    // ── Admin Orgs (Real Admin Session Only, Redacted Secrets) ───────────────
    if (route === '/admin/orgs' && (method === 'GET' || method === 'POST')) {
      const [{ auth }, { isAdminEmail }, { PUBLIC_JUDGE_EMAIL }] = await Promise.all([
        import('@/lib/auth'),
        import('@/lib/adminEmails'),
        import('@/lib/judgeSandbox'),
      ])
      const session = await auth()
      const sessionEmail = session?.user?.email?.trim().toLowerCase() || ''
      const isRealAdmin =
        Boolean(session?.user?.id) &&
        sessionEmail !== PUBLIC_JUDGE_EMAIL &&
        (session?.user as { isAdmin?: boolean } | undefined)?.isAdmin !== false &&
        isAdminEmail(sessionEmail)

      if (!isRealAdmin) {
        return fail('Forbidden: admin access required', 403)
      }

      if (method === 'GET') {
        const orgs = await whatsappService.listOrgs()
        return NextResponse.json(orgs)
      }

      const body = await req.json().catch(() => ({}))
      if (!body.name) return fail('name required', 400)
      const created = await whatsappService.createOrg(String(body.name), session!.user!.id)
      return ok(created, 201, 'Resource created successfully')
    }

    // ── Phones ───────────────────────────────────────────────────────────────
    if (method === 'GET' && route === '/phones/all') {
      const phones = await sessionService.getAllPhonesMerged(orgId)
      return ok(phones)
    }
    if (method === 'POST' && (route === '/phones/create' || route === '/v1/phones')) {
      const body = await req.json().catch(() => ({}))
      const phone = await sessionService.createPhone(orgId)
      if (typeof body?.label === 'string' && body.label.trim()) {
        return ok({ ...phone, phone_label: body.label.trim() }, 201, 'Resource created successfully')
      }
      return ok(phone, 201, 'Resource created successfully')
    }
    if (
      method === 'DELETE' &&
      slug[0] === 'v1' &&
      slug[1] === 'phones' &&
      slug[2] &&
      slug.length === 3
    ) {
      const phoneId = decodeURIComponent(slug[2])
      const deleted = await sessionService.deletePhone(phoneId, orgId)
      if (!deleted) return fail('Phone not found', 404)
      return ok({ success: true })
    }
    if (method === 'GET' && route === '/phones') {
      const phone = getPhoneParam(req)
      if (!phone) return fail('x-phone header or ?phone= query required', 400)
      const data = sessionService.getPhone(phone, orgId)
      if (!data) return fail('Phone not found', 404)
      return ok(data)
    }
    if (method === 'GET' && route === '/phones/qr') {
      const phone = getPhoneParam(req)
      if (!phone) return fail('x-phone header or ?phone= query required', 400)
      const qr = await sessionService.getQrCodeAsync(phone, orgId)
      if (!qr) {
        return fail('QR code not available yet — wait 2s or click Restart', 404)
      }
      return new NextResponse(qr, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      })
    }
    if (
      method === 'GET' &&
      ((slug[0] === 'v1' && slug[1] === 'phones' && slug[2] && slug[3] === 'qr') ||
        (slug[0] === 'phones' && slug[1] && slug[2] === 'qr'))
    ) {
      const phoneId = decodeURIComponent(slug[0] === 'v1' ? slug[2] : slug[1])
      const qr = await sessionService.getQrCodeAsync(phoneId, orgId)
      if (!qr) {
        return fail('QR code not available yet — wait 2s or click Restart', 404)
      }
      if (
        req.nextUrl.searchParams.get('format') === 'raw' ||
        req.headers.get('accept') === 'text/plain'
      ) {
        return new NextResponse(qr, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }
      const qrDataUrl = await QRCode.toDataURL(qr, { width: 256, margin: 2 }).catch(() => null)
      return ok({
        phone_id: phoneId,
        qr_code: qr,
        qr_code_data_url: qrDataUrl,
        qr,
      })
    }
    if (method === 'POST' && route === '/phones/pairing-code') {
      const body = await req.json().catch(() => ({}))
      const phone = getPhoneParam(req) || String(body.phone || '')
      const phoneNumber = String(body.phone_number || body.phoneNumber || '')
      if (!phone || !phoneNumber) {
        return fail('x-phone and phone_number are required', 400)
      }
      const code = await sessionService.requestPairingCode(phone, phoneNumber, orgId)
      return ok({ code })
    }
    if (method === 'DELETE' && route === '/phones/delete') {
      const phone = getPhoneParam(req)
      if (!phone) return fail('x-phone header or ?phone= query required', 400)
      const deleted = await sessionService.deletePhone(phone, orgId)
      if (!deleted) return fail('Phone not found', 404)
      return ok({ success: true })
    }
    if (method === 'POST' && route === '/phones/reset') {
      const phone = getPhoneParam(req)
      if (!phone) return fail('x-phone header or ?phone= query required', 400)
      const reset = await sessionService.resetPhone(phone, orgId)
      if (!reset) return fail('Phone not found', 404)
      return ok({ success: true })
    }
    if (method === 'POST' && route === '/phones/restart') {
      const phone = getPhoneParam(req)
      if (!phone) return fail('x-phone header or ?phone= query required', 400)
      const restarted = await sessionService.restartPhone(phone, orgId)
      if (!restarted) return fail('Phone not found', 404)
      return ok({ success: true })
    }

    // ── Messages ─────────────────────────────────────────────────────────────
    if (method === 'POST' && route === '/message/send') {
      const body = await req.json().catch(() => ({}))
      const phone = getPhoneParam(req) || 'default'
      const chatId = String(body.chat_id || '').trim()
      const message = String(body.message || '').trim()
      if (!chatId || !message) return fail('chat_id and message are required', 400)
      const res = await sessionService.sendMessage(phone, chatId, message, orgId)
      return ok(res)
    }
    if (method === 'POST' && route === '/message/reply') {
      const body = await req.json().catch(() => ({}))
      const phone = getPhoneParam(req) || 'default'
      const chatId = String(body.chat_id || '').trim()
      const message = String(body.message || '').trim()
      if (!chatId || !message) return fail('chat_id and message are required', 400)
      const res = await sessionService.sendReply(
        phone,
        chatId,
        message,
        typeof body.quoted_message_id === 'string' ? body.quoted_message_id : undefined,
        orgId,
      )
      return ok(res)
    }
    if (method === 'POST' && route === '/message/react') {
      const body = await req.json().catch(() => ({}))
      const phone = getPhoneParam(req) || 'default'
      const res = await sessionService.sendReaction(
        phone,
        String(body.message_id || ''),
        String(body.chat_id || ''),
        String(body.emoji || '👍'),
        orgId,
      )
      return ok(res)
    }
    if (method === 'POST' && route === '/message/send-media') {
      const body = await req.json().catch(() => ({}))
      const phone = getPhoneParam(req) || 'default'
      if (!body.chat_id || !body.url) return fail('chat_id and url are required', 400)
      const durationSec =
        typeof body.durationSec === 'number'
          ? body.durationSec
          : typeof body.duration === 'number'
            ? body.duration
            : null
      const res = await sessionService.sendMedia(
        phone,
        String(body.chat_id),
        String(body.media_type || 'document'),
        String(body.url),
        typeof body.caption === 'string' ? body.caption : undefined,
        typeof body.filename === 'string' ? body.filename : undefined,
        orgId,
        durationSec,
      )
      return ok(res)
    }
    if (method === 'GET' && route === '/chats/messages') {
      const phone = getPhoneParam(req) || 'default'
      const start = req.nextUrl.searchParams.get('start_time') || undefined
      const end = req.nextUrl.searchParams.get('end_time') || undefined
      const mem = sessionService.listMessages(phone, start, end, orgId)
      if (mem.length > 0) return ok({ messages: mem })
      const persisted = await whatsappService.getMessages(orgId, phone === 'default' ? null : phone)
      return ok({ messages: persisted })
    }
    if (method === 'GET' && route === '/chats/notifications') {
      const phone = getPhoneParam(req) || 'default'
      const start = req.nextUrl.searchParams.get('start_time') || undefined
      const end = req.nextUrl.searchParams.get('end_time') || undefined
      return ok({ messages: sessionService.listNotifications(phone, start, end, orgId) })
    }
    if (method === 'GET' && (route === '/v1/messages' || route === '/api/messages')) {
      const chatId =
        req.nextUrl.searchParams.get('chat_id') ||
        req.nextUrl.searchParams.get('chat') ||
        undefined
      const limit = Number(req.nextUrl.searchParams.get('limit') || 200)
      const phone = getPhoneParam(req)
      const messages = await whatsappService.getMessages(orgId, phone, chatId, limit)
      if (route === '/api/messages') return NextResponse.json(messages)
      return ok({ messages })
    }
    if (method === 'GET' && slug[0] === 'message' && slug[1]) {
      const msgId = decodeURIComponent(slug[1])
      const mem = sessionService.fetchMessage(msgId, getPhoneParam(req) || 'default', orgId)
      if (mem) return ok(mem)
      const dbMsg = await prisma.wa_message.findFirst({
        where: {
          orgId,
          isDeleted: false,
          OR: [{ uniqueId: msgId }, { id: msgId }],
        },
        include: { deliveries: true },
      })
      if (!dbMsg || (dbMsg.orgId && dbMsg.orgId !== orgId)) return fail('Message not found', 404)
      return ok(whatsappService.enrichMessage(dbMsg))
    }

    // ── Contacts ─────────────────────────────────────────────────────────────
    if (method === 'POST' && route === '/contacts/check') {
      const body = await req.json().catch(() => ({}))
      const ids = Array.isArray(body.contact_ids) ? (body.contact_ids as string[]) : []
      if (ids.length === 0) return fail('contact_ids array required', 400)
      const res = await sessionService.contactCheck(getPhoneParam(req) || 'default', ids, orgId)
      return ok(res)
    }
    if (method === 'GET' && route === '/v1/contacts') {
      const offset = Number(req.nextUrl.searchParams.get('offset') || 0)
      const limit = Number(req.nextUrl.searchParams.get('limit') || 500)
      const search = req.nextUrl.searchParams.get('search') || undefined
      const res = await whatsappService.listContacts(
        orgId,
        offset,
        limit,
        search,
        getPhoneParam(req),
      )
      return ok(res)
    }
    if (method === 'POST' && route === '/v1/contacts/create') {
      const body = await req.json().catch(() => ({}))
      if (!body.contact_id) return fail('contact_id required', 400)
      const c = await whatsappService.upsertContact(
        String(body.contact_id),
        typeof body.contact_name === 'string' ? body.contact_name : null,
        null,
        orgId,
        getPhoneParam(req),
      )
      return ok(c, 201, 'Resource created successfully')
    }
    if (method === 'PATCH' && slug[0] === 'v1' && slug[1] === 'contacts' && slug[2]) {
      const body = await req.json().catch(() => ({}))
      const c = await whatsappService.upsertContact(
        decodeURIComponent(slug[2]),
        typeof body.name === 'string' ? body.name : null,
        typeof body.phone === 'string' ? body.phone : null,
        orgId,
        getPhoneParam(req),
      )
      return ok(c)
    }

    // ── Chats & Labels ───────────────────────────────────────────────────────
    if (method === 'GET' && slug[0] === 'chat' && slug[1]) {
      const data = await sessionService.fetchChat(
        decodeURIComponent(slug[1]),
        getPhoneParam(req) || 'default',
        orgId,
      )
      return ok(data)
    }
    if (method === 'GET' && (route === '/v1/chats' || route === '/api/chats')) {
      const incArch = req.nextUrl.searchParams.get('include_archived')
      const includeArchived = incArch === '1' || incArch === 'true'
      const chats = await whatsappService.getRecentChats(orgId, getPhoneParam(req), {
        includeArchived,
      })
      return ok({ chats })
    }
    if (method === 'GET' && slug[0] === 'api' && slug[1] === 'chats' && slug[2] === 'label' && slug[3]) {
      const chats = await whatsappService.getChatsByLabel(decodeURIComponent(slug[3]), orgId)
      return ok(chats)
    }
    if (
      method === 'DELETE' &&
      (slug[0] === 'api' || slug[0] === 'v1') &&
      slug[1] === 'chats' &&
      slug[2] &&
      slug.length === 3
    ) {
      const targetChatId = decodeURIComponent(slug[2])
      await whatsappService.deleteChat(targetChatId, orgId)
      return ok({ success: true })
    }
    if (
      method === 'POST' &&
      (slug[0] === 'api' || slug[0] === 'v1') &&
      slug[1] === 'chats' &&
      slug[2] &&
      slug[3] === 'archive'
    ) {
      const body = await req.json().catch(() => ({}))
      const isArchived =
        body.archived !== undefined
          ? Boolean(body.archived)
          : body.is_archived !== undefined
            ? Boolean(body.is_archived)
            : true
      const updated = await whatsappService.archiveChat(
        decodeURIComponent(slug[2]),
        orgId,
        isArchived,
        getPhoneParam(req) || 'default',
      )
      return ok(updated)
    }
    if (method === 'POST' && slug[0] === 'v1' && slug[1] === 'chats' && slug[3] === 'assign') {
      const body = await req.json().catch(() => ({}))
      const updated = await whatsappService.setChatStatus(
        decodeURIComponent(slug[2]),
        orgId,
        'open',
        typeof body.assigned_to === 'string' ? body.assigned_to : null,
      )
      return ok(updated)
    }
    if (method === 'POST' && slug[0] === 'v1' && slug[1] === 'chats' && slug[3] === 'label') {
      const body = await req.json().catch(() => ({}))
      const labelId = body.label_id || body.labelId
      if (!labelId) return fail('label_id required', 400)
      const res = await whatsappService.addChatLabel(
        decodeURIComponent(slug[2]),
        String(labelId),
        orgId,
      )
      return ok(res)
    }
    if (slug[0] === 'api' && slug[1] === 'chats' && slug[2] && slug[3] === 'status') {
      const chatId = decodeURIComponent(slug[2])
      if (method === 'GET') {
        const s = await whatsappService.getChatStatus(chatId, orgId)
        return ok(s || { chat_id: chatId, org_id: orgId, status: 'open', assigned_to: null })
      }
      if (method === 'PUT') {
        const body = await req.json().catch(() => ({}))
        const updated = await whatsappService.setChatStatus(
          chatId,
          orgId,
          String(body.status || 'open'),
          typeof body.assigned_to === 'string' ? body.assigned_to : undefined,
        )
        return ok(updated)
      }
    }
    if (
      (slug[0] === 'api' || slug[0] === 'v1') &&
      slug[1] === 'chats' &&
      slug[2] &&
      slug[3] === 'labels'
    ) {
      const chatId = decodeURIComponent(slug[2])
      if (method === 'GET') return ok(await whatsappService.getChatLabels(chatId, orgId))
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        const listIds = Array.isArray(body.label_ids)
          ? body.label_ids
          : Array.isArray(body.labelIds)
            ? body.labelIds
            : null
        if (listIds) {
          for (const lid of listIds) {
            await whatsappService.addChatLabel(chatId, String(lid), orgId)
          }
          return ok(await whatsappService.getChatLabels(chatId, orgId))
        }
        const singleLabelId = body.label_id || body.labelId
        if (singleLabelId) {
          return ok(await whatsappService.addChatLabel(chatId, String(singleLabelId), orgId))
        }
        const labelName = typeof body.name === 'string' ? body.name.trim() : typeof body.label === 'string' ? body.label.trim() : ''
        if (labelName) {
          const createdLabel = await whatsappService.createLabel(
            orgId,
            labelName,
            typeof body.color === 'string' ? body.color : '#25D366',
          )
          await whatsappService.addChatLabel(chatId, createdLabel.id, orgId)
          return ok(createdLabel, 201)
        }
        return fail('label_id required', 400)
      }
      if (method === 'DELETE' && slug[4]) {
        await whatsappService.removeChatLabel(chatId, decodeURIComponent(slug[4]), orgId)
        return ok({ success: true })
      }
    }

    if (route === '/api/labels' || route === '/v1/labels') {
      if (method === 'GET') return ok(await whatsappService.listLabels(orgId))
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        if (!body.name) return fail('name required', 400)
        const label = await whatsappService.createLabel(
          orgId,
          String(body.name),
          typeof body.color === 'string' ? body.color : '#25D366',
        )
        return ok(label, 201, 'Resource created successfully')
      }
    }
    if (
      method === 'DELETE' &&
      (slug[0] === 'api' || slug[0] === 'v1') &&
      slug[1] === 'labels' &&
      slug[2]
    ) {
      await whatsappService.deleteLabel(decodeURIComponent(slug[2]), orgId)
      return ok({ success: true })
    }

    // ── Chat Persistence Layer (/api/v2/wa/persistence/*) ───────────────────
    if (slug[0] === 'persistence') {
      const { handleWaPersistenceSubroute } = await import('@/lib/whatsapp/persistenceRouter')
      return await handleWaPersistenceSubroute(req, slug.slice(1), orgId, userId)
    }

    // ── Webhooks ─────────────────────────────────────────────────────────────
    if (method === 'GET' && route === '/api/webhooks/signing-key') {
      const key = await whatsappService.getSigningKey(orgId)
      return ok({ signing_key: key })
    }
    if (method === 'POST' && route === '/api/webhooks/signing-key/regenerate') {
      const key = await whatsappService.regenerateSigningKey(orgId)
      return ok({ signing_key: key })
    }
    if (route === '/api/webhooks') {
      if (method === 'GET') return ok(await whatsappService.listWebhooks(orgId))
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        if (!body.url) return fail('url required', 400)
        const wh = await whatsappService.createWebhook(
          orgId,
          String(body.url),
          typeof body.secret === 'string' ? body.secret : null,
          Array.isArray(body.events) ? (body.events as string[]) : [],
          Array.isArray(body.phones) ? (body.phones as string[]) : ['all'],
        )
        return ok(wh, 201, 'Resource created successfully')
      }
    }
    if (slug[0] === 'api' && slug[1] === 'webhooks' && slug[2]) {
      const whId = Number(slug[2])
      if (!Number.isInteger(whId) || whId <= 0) {
        return fail('Invalid webhook id', 400)
      }
      if (method === 'POST' && slug[3] === 'test') {
        await whatsappService.dispatchWebhooks(orgId, null, 'test.ping', {
          message: 'OutreachAI WhatsApp test webhook ping',
          timestamp: new Date().toISOString(),
        })
        return ok({ queued: true })
      }
      if (method === 'PUT' || method === 'PATCH') {
        const body = await req.json().catch(() => ({}))
        return ok(await whatsappService.updateWebhook(orgId, whId, body))
      }
      if (method === 'DELETE') {
        await whatsappService.deleteWebhook(whId, orgId)
        return ok({ success: true })
      }
    }

    // ── Tickets ──────────────────────────────────────────────────────────────
    if (route === '/api/tickets' || route === '/v1/tickets') {
      if (method === 'GET') {
        const status = req.nextUrl.searchParams.get('status') || undefined
        return ok(await whatsappService.listTickets(orgId, status))
      }
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        if (!body.subject) return fail('subject required', 400)
        const t = await whatsappService.createTicket(orgId, {
          subject: String(body.subject),
          chatId: typeof body.chat_id === 'string' ? body.chat_id : undefined,
          priority: typeof body.priority === 'string' ? body.priority : 'medium',
          description: typeof body.description === 'string' ? body.description : undefined,
        })
        return ok(t, 201, 'Resource created successfully')
      }
    }
    if (method === 'POST' && route === '/v1/tickets/create') {
      const body = await req.json().catch(() => ({}))
      if (!body.subject) return fail('subject required', 400)
      const t = await whatsappService.createTicket(orgId, {
        subject: String(body.subject),
        chatId: typeof body.chat_id === 'string' ? body.chat_id : undefined,
        priority: typeof body.priority === 'string' ? body.priority : 'medium',
        description: typeof body.description === 'string' ? body.description : undefined,
      })
      return ok(t, 201, 'Resource created successfully')
    }
    if ((slug[0] === 'api' || slug[0] === 'v1') && slug[1] === 'tickets' && slug[2]) {
      const id = decodeURIComponent(slug[2])
      if (method === 'PUT' || method === 'PATCH') {
        const body = await req.json().catch(() => ({}))
        return ok(await whatsappService.updateTicket(orgId, id, body))
      }
      if (method === 'DELETE') {
        await whatsappService.deleteTicket(id, orgId)
        return ok({ success: true })
      }
    }

    // ── AI Auto-Responder & Knowledge Base ───────────────────────────────────
    if (route === '/api/ai-agent') {
      if (method === 'GET') {
        const cfg = await whatsappService.getAiConfig(orgId)
        if (!cfg) {
          return ok({
            orgId,
            enabled: false,
            nickname: 'AI Sales Assistant',
            instructions: '',
            archetype: 'professional',
            delaySeconds: 2,
          })
        }
        return ok({
          ...cfg,
          anthropicKey: cfg.anthropicKey ? `••••${cfg.anthropicKey.slice(-4)}` : null,
        })
      }
      if (method === 'PUT') {
        const body = await req.json().catch(() => ({}))
        const saved = await whatsappService.upsertAiConfig(orgId, {
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          nickname: typeof body.nickname === 'string' ? body.nickname : undefined,
          instructions: typeof body.instructions === 'string' ? body.instructions : undefined,
          archetype: typeof body.archetype === 'string' ? body.archetype : undefined,
          delaySeconds: typeof body.delaySeconds === 'number' ? body.delaySeconds : undefined,
        })
        return ok(saved)
      }
    }
    if (method === 'POST' && route === '/api/ai-agent/toggle') {
      const current = await whatsappService.getAiConfig(orgId)
      const saved = await whatsappService.upsertAiConfig(orgId, {
        enabled: !current?.enabled,
      })
      return ok({ enabled: saved.enabled })
    }
    if (method === 'POST' && route === '/api/ai-agent/test') {
      const body = await req.json().catch(() => ({}))
      const msg = String(body.message || '').trim()
      if (!msg) return fail('message required', 400)
      const reply = await whatsappService.generateAiAutoReply(orgId, msg)
      return ok({ reply })
    }

    if (method === 'GET' && (route === '/v1/knowledge-base' || route === '/api/knowledge-base')) {
      return ok(await whatsappService.listKnowledgeBase(orgId))
    }
    if (
      method === 'POST' &&
      (route === '/v1/knowledge-base/faq/create' ||
        route === '/v1/knowledge-base' ||
        route === '/v1/knowledge-base/faq')
    ) {
      const body = await req.json().catch(() => ({}))
      if (!body.question || !body.answer) return fail('question and answer required', 400)
      const faq = await whatsappService.createFaq(
        orgId,
        String(body.question),
        String(body.answer),
      )
      return ok(faq, 201, 'Resource created successfully')
    }
    if (
      slug[0] === 'v1' &&
      slug[1] === 'knowledge-base' &&
      slug[2] === 'faq' &&
      slug[3] &&
      slug[3] !== 'create'
    ) {
      const faqId = decodeURIComponent(slug[3])
      if (method === 'PATCH' || method === 'PUT') {
        const body = await req.json().catch(() => ({}))
        return ok(await whatsappService.updateFaq(orgId, faqId, body))
      }
      if (method === 'DELETE') {
        await whatsappService.deleteFaq(faqId, orgId)
        return ok({ success: true })
      }
    }
    if (
      slug[0] === 'v1' &&
      slug[1] === 'knowledge-base' &&
      slug[2] &&
      slug[2] !== 'faq' &&
      slug.length === 3
    ) {
      const faqId = decodeURIComponent(slug[2])
      if (method === 'PATCH' || method === 'PUT') {
        const body = await req.json().catch(() => ({}))
        return ok(await whatsappService.updateFaq(orgId, faqId, body))
      }
      if (method === 'DELETE') {
        await whatsappService.deleteFaq(faqId, orgId)
        return ok({ success: true })
      }
    }

    // ── Scheduled Messages (Pure Read + Retry + Mark-Sent + Delete) ──────────
    if (route === '/api/scheduled') {
      if (method === 'GET') {
        return ok(await whatsappService.listScheduled(orgId))
      }
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        const chatId = String(body.chat_id || body.toPhone || '').trim()
        const message = String(body.message || '').trim()
        const mediaUrl = typeof body.mediaUrl === 'string' && body.mediaUrl.trim() ? body.mediaUrl.trim() : null
        const mediaType = typeof body.mediaType === 'string' && body.mediaType.trim() ? body.mediaType.trim() : null
        const mediaFilename =
          typeof body.mediaFilename === 'string' && body.mediaFilename.trim()
            ? body.mediaFilename.trim()
            : null
        const bookingId =
          typeof body.bookingId === 'string' && body.bookingId.trim()
            ? body.bookingId.trim()
            : typeof body.booking_id === 'string' && body.booking_id.trim()
              ? body.booking_id.trim()
              : undefined
        const scheduledAt = body.scheduled_at
          ? new Date(String(body.scheduled_at))
          : body.scheduledAt
            ? new Date(String(body.scheduledAt))
            : null
        if (!chatId || (!message && !mediaUrl) || !scheduledAt || Number.isNaN(scheduledAt.getTime())) {
          return fail('chat_id, message (or mediaUrl), and valid scheduled_at are required', 400)
        }
        const item = await whatsappService.createScheduled(orgId, {
          chatId,
          orgPhone: getPhoneParam(req) || String(body.org_phone || 'default'),
          bookingId,
          message: message || (mediaType === 'ptt' ? '🎙️ Scheduled voice note' : `📎 ${mediaFilename || 'Attachment'}`),
          scheduledAt,
          mediaUrl,
          mediaType,
          mediaFilename,
        })
        return ok(item, 201, 'Resource created successfully')
      }
    }
    if (slug[0] === 'api' && slug[1] === 'scheduled' && slug[2]) {
      const schedId = decodeURIComponent(slug[2])

      if (method === 'POST' && slug[3] === 'retry') {
        const item = await prisma.wa_scheduled_message.findFirst({
          where: { id: schedId, orgId },
        })
        if (!item || (item.orgId && item.orgId !== orgId)) {
          return fail('Scheduled message not found', 404)
        }
        await prisma.wa_scheduled_message.update({
          where: { id: item.id },
          data: { status: 'pending', error: null, scheduledAt: new Date() },
        })
        await executeWaScheduledJob({
          id: item.id,
          orgId,
          chatId: item.chatId,
          orgPhone: item.orgPhone,
          message: item.message,
        }).catch(() => {})
        const refreshed =
          (await prisma.wa_scheduled_message.findFirst({
            where: { id: item.id, orgId },
          })) ?? item
        const digits = normalizeWhatsAppDigits(refreshed.chatId) || ''
        return ok({
          ...refreshed,
          wa_me_url: digits
            ? buildWaMeUrl(digits, refreshed.message, {
                mediaUrl: refreshed.mediaUrl,
                mediaType: refreshed.mediaType,
                mediaFilename: refreshed.mediaFilename,
              })
            : '',
        })
      }

      if (method === 'POST' && slug[3] === 'mark-sent') {
        const item = await prisma.wa_scheduled_message.findFirst({
          where: { id: schedId, orgId },
        })
        if (!item || (item.orgId && item.orgId !== orgId)) {
          return fail('Scheduled message not found', 404)
        }
        const targetUserId = userId || org.userId
        if (item.status !== 'sent' && targetUserId) {
          await recordManualWaMeSend({
            userId: targetUserId,
            toPhone: item.chatId,
            message: item.message,
            mediaUrl: item.mediaUrl,
            mediaType: item.mediaType,
            mediaFilename: item.mediaFilename,
          }).catch(() => {})
        }
        const updated = await prisma.wa_scheduled_message.update({
          where: { id: item.id },
          data: { status: 'sent', sentAt: new Date(), error: null },
        })
        return ok(updated)
      }

      if (method === 'DELETE' && slug.length === 3) {
        await whatsappService.deleteScheduled(schedId, orgId)
        return ok({ success: true })
      }
    }

    // ── Global STOP Opt-Outs (/api/v2/wa/api/opt-outs) ───────────────────────
    if (route === '/api/opt-outs') {
      if (method === 'GET') {
        const rows = await prisma.wa_opt_out.findMany({
          where: { orgId },
          orderBy: { createdAt: 'desc' },
          take: 500,
        })
        return ok(rows)
      }
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        const digits = normalizeWhatsAppDigits(String(body.phone || body.toPhone || ''))
        if (!digits) return fail('Valid phone number (7–15 digits) is required', 400)
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'STOP'
        const source =
          typeof body.source === 'string' && body.source.trim()
            ? body.source.trim()
            : 'manual_dashboard'
        const targetUserId = userId || org.userId

        if (targetUserId) {
          await recordWhatsAppOptOut({
            userId: targetUserId,
            phone: digits,
            reason,
            source,
            orgId,
          })
        }

        const row = await prisma.wa_opt_out.upsert({
          where: { orgId_phone: { orgId, phone: digits } },
          create: {
            orgId,
            userId: targetUserId || orgId,
            phone: digits,
            reason,
            source,
          },
          update: { reason, source },
        })
        return ok(row, 201, 'Opt-out recorded')
      }
    }
    if (method === 'DELETE' && slug[0] === 'api' && slug[1] === 'opt-outs' && slug[2]) {
      const phoneOrId = decodeURIComponent(slug[2])
      const digits = normalizeWhatsAppDigits(phoneOrId)
      await prisma.wa_opt_out.deleteMany({
        where: {
          orgId,
          OR: [
            { id: phoneOrId },
            { phone: phoneOrId },
            ...(digits ? [{ phone: digits }] : []),
          ],
        },
      })
      const targetUserId = userId || org.userId
      if (targetUserId && digits) {
        try {
          await prisma.lead.updateMany({
            where: {
              leadList: { userId: targetUserId },
              status: 'unsubscribed',
              phone: { contains: digits.slice(-10) },
            },
            data: { status: 'pending' },
          })
        } catch {}
      }
      return ok({ success: true })
    }

    // ── Bulk Broadcasts & Anti-Ban Drip Queue ────────────────────────────────
    if (route === '/api/broadcasts') {
      const targetUserId = userId || org.userId
      if (!targetUserId) return fail('User context required', 400)
      const { waBroadcastService } = await import('@/lib/whatsapp/broadcastService')

      if (method === 'GET') {
        return ok(await waBroadcastService.listBroadcasts(targetUserId))
      }
      if (method === 'POST') {
        const body = await req.json().catch(() => ({}))
        const mediaUrl = typeof body.mediaUrl === 'string' && body.mediaUrl.trim() ? body.mediaUrl.trim() : null
        const mediaType = typeof body.mediaType === 'string' && body.mediaType.trim() ? body.mediaType.trim() : null
        const mediaFilename =
          typeof body.mediaFilename === 'string' && body.mediaFilename.trim()
            ? body.mediaFilename.trim()
            : null
        if (!body.templateBody && !body.message && !mediaUrl) {
          return fail('templateBody or mediaUrl is required', 400)
        }
        const created = await waBroadcastService.createBroadcast({
          userId: targetUserId,
          name: String(body.name || 'WhatsApp Broadcast'),
          templateBody: String(body.templateBody || body.message || ''),
          mediaUrl,
          mediaType,
          mediaFilename,
          leadListId: typeof body.leadListId === 'string' && body.leadListId ? body.leadListId : null,
          // Only the fields a caller may set: leadId links a recipient to a lead and is
          // set server-side by the Automate Agent, never taken from a request.
          manualPhones: Array.isArray(body.manualPhones)
            ? body.manualPhones.map(
                (m: { phone?: unknown; firstName?: unknown; lastName?: unknown; company?: unknown }) => ({
                  phone: String(m?.phone ?? ''),
                  firstName: typeof m?.firstName === 'string' ? m.firstName : undefined,
                  lastName: typeof m?.lastName === 'string' ? m.lastName : undefined,
                  company: typeof m?.company === 'string' ? m.company : undefined,
                }),
              )
            : undefined,
          dailyCap: body.dailyCap ? Number(body.dailyCap) : 50,
          minJitterSec: body.minJitterSec ? Number(body.minJitterSec) : 20,
          maxJitterSec: body.maxJitterSec ? Number(body.maxJitterSec) : 45,
        })
        return ok(created, 201, 'Broadcast created')
      }
    }

    if (
      method === 'POST' &&
      slug[0] === 'api' &&
      slug[1] === 'broadcasts' &&
      slug[2] === 'recipient' &&
      slug[3] &&
      slug[4] === 'mark-sent'
    ) {
      const targetUserId = userId || org.userId
      if (!targetUserId) return fail('User context required', 400)
      const { waBroadcastService } = await import('@/lib/whatsapp/broadcastService')
      return ok(await waBroadcastService.markRecipientSentViaWaMe(slug[3], targetUserId))
    }

    if (
      method === 'PATCH' &&
      slug[0] === 'api' &&
      slug[1] === 'broadcasts' &&
      slug[2] &&
      slug.length === 3
    ) {
      const body = await req.json().catch(() => ({}))
      const rawAction = String(
        body.action ||
          (body.status === 'paused'
            ? 'pause'
            : body.status === 'active'
              ? 'resume'
              : ''),
      ).trim() as BroadcastControlAction
      if (rawAction !== 'pause' && rawAction !== 'resume' && rawAction !== 'retry_failed') {
        return fail('action must be pause, resume, or retry_failed', 400)
      }
      const { waBroadcastService } = await import('@/lib/whatsapp/broadcastService')
      const updated = await waBroadcastService.updateBroadcastStatus(
        orgId,
        decodeURIComponent(slug[2]),
        rawAction,
      )
      return ok(updated)
    }

    if (
      method === 'DELETE' &&
      slug[0] === 'api' &&
      slug[1] === 'broadcasts' &&
      slug[2] &&
      slug.length === 3
    ) {
      const targetUserId = userId || org.userId
      if (!targetUserId) return fail('User context required', 400)
      const { waBroadcastService } = await import('@/lib/whatsapp/broadcastService')
      return ok(await waBroadcastService.deleteBroadcast(decodeURIComponent(slug[2]), targetUserId))
    }

    // ── Analytics, Search, Stats, Team & SSE ─────────────────────────────────
    if (method === 'GET' && route === '/api/analytics') {
      return ok(await whatsappService.getAnalytics(orgId))
    }
    if (method === 'GET' && route === '/api/db-stats') {
      return ok(await whatsappService.getStats(orgId))
    }
    if (method === 'GET' && route === '/api/search') {
      const q = req.nextUrl.searchParams.get('q') || ''
      return ok(await whatsappService.searchMessages(orgId, q))
    }
    if (method === 'GET' && route === '/v1/team') {
      return ok([{ id: orgId, name: org.name, role: 'owner', active: true }])
    }

    if (method === 'GET' && route === '/api/events') {
      const encoder = new TextEncoder()
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(': connected\n\n'))
          const onEvent = (eventName: string) => (payload: Record<string, unknown>) => {
            if (payload.orgId && payload.orgId !== orgId) return
            controller.enqueue(
              encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`),
            )
          }
          const handlers = [
            ['org.phone.qr', onEvent('org.phone.qr')],
            ['org.phone.connected', onEvent('org.phone.connected')],
            ['org.phone.disconnected', onEvent('org.phone.disconnected')],
            ['message.created', onEvent('message.created')],
            ['message.updated', onEvent('message.updated')],
          ] as const

          for (const [evt, fn] of handlers) smEvents.on(evt, fn)
          const hb = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(': heartbeat\n\n'))
            } catch {
              clearInterval(hb)
            }
          }, 25_000)

          req.signal.addEventListener('abort', () => {
            clearInterval(hb)
            for (const [evt, fn] of handlers) smEvents.off(evt, fn)
            try {
              controller.close()
            } catch {
              // Already closed
            }
          })
        },
      })

      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        },
      })
    }

    return fail(`Unknown WhatsApp endpoint: ${method} /api/v2/wa${route}`, 404)
  } catch (err) {
    if (err instanceof MediaVaultTooLargeError) {
      return fail(err.message, 413)
    }
    if (err instanceof UnsafeOutboundUrlError) {
      return fail(err.message, 400)
    }
    const message = err instanceof Error ? err.message : 'Internal WhatsApp gateway error'
    if (/exceeds 4 mb|payload too large/i.test(message)) {
      return fail(message, 413)
    }
    if (/not found/i.test(message)) {
      return fail(message, 404)
    }
    if (/forbidden|admin access/i.test(message)) {
      return fail(message, 403)
    }
    const isClientErr =
      /not connected|invalid|unsafe|blocked|required|initializing|no valid whatsapp/i.test(message)
    return fail(message, isClientErr ? 400 : 500)
  }
}

// Re-export ensureUserWaOrg so TypeScript keeps the import live if needed
void ensureUserWaOrg

export const GET = handleRequest
export const POST = handleRequest
export const PUT = handleRequest
export const PATCH = handleRequest
export const DELETE = handleRequest
