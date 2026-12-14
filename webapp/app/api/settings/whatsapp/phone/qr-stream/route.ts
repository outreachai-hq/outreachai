import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import {
  dispatchWorkerCommand,
  ensureUserWaOrg,
  getActiveWorkerStatus,
  isDedicatedWorkerProcess,
  renderQrDataUrl,
  sessionService,
  smEvents,
} from '@/lib/whatsapp'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

function formatSse(event: string, payload: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}

/**
 * Live Server-Sent Events (`text/event-stream`) WhatsApp QR & Phone-Number Pairing stream.
 *
 * Keeps the serverless Lambda + Baileys Noise XX WebSocket awake across the entire
 * QR emission -> scan (`pair-success`) -> `515 restartRequired` -> 812 Signal pre-key
 * batch commit -> `CONNECTED` handshake.
 */
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const userId = session.user.id
  const org = await ensureUserWaOrg(userId)
  const requestedPhone = req.nextUrl.searchParams.get('phone')?.trim() || 'auto'
  const pairNumber = req.nextUrl.searchParams.get('pairNumber')?.trim() || ''

  const selectFields = {
    phoneId: true,
    orgPhone: true,
    displayName: true,
    isReady: true,
  } as const

  let dbPhone: {
    phoneId: string
    orgPhone: string | null
    displayName: string | null
    isReady: boolean
  } | null =
    requestedPhone !== 'auto'
      ? await prisma.wa_phone
          .findFirst({
            where: {
              orgId: org.id,
              OR: [{ phoneId: requestedPhone }, { orgPhone: requestedPhone }],
            },
            select: selectFields,
          })
          .catch(() => null)
      : await prisma.wa_phone
          .findFirst({
            where: { orgId: org.id, isReady: false },
            orderBy: { createdAt: 'desc' },
            select: selectFields,
          })
          .catch(() => null)

  if (!dbPhone) {
    if (requestedPhone !== 'auto') {
      return new Response(JSON.stringify({ error: 'Phone session not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const newPhoneId = crypto.randomUUID()
    dbPhone = await prisma.wa_phone
      .upsert({
        where: { phoneId: newPhoneId },
        create: {
          phoneId: newPhoneId,
          orgId: org.id,
          waState: 'CONNECTING',
          isReady: false,
          isBrowserOpen: true,
        },
        update: {
          waState: 'CONNECTING',
          isBrowserOpen: true,
        },
        select: selectFields,
      })
      .catch(() => ({
        phoneId: newPhoneId,
        orgPhone: null,
        displayName: null,
        isReady: false,
      }))
  }

  const resolvedPhone = dbPhone!
  const targetPhoneId = resolvedPhone.phoneId
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null
      let renewTimer: ReturnType<typeof setTimeout> | null = null
      let pollTimer: ReturnType<typeof setInterval> | null = null

      const send = (event: string, data: Record<string, unknown>) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(formatSse(event, data)))
        } catch {
          closed = true
        }
      }

      const sendComment = (comment: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`: ${comment}\n\n`))
        } catch {
          closed = true
        }
      }

      const cleanup = () => {
        if (closed) return
        closed = true
        if (heartbeatTimer) clearInterval(heartbeatTimer)
        if (renewTimer) clearTimeout(renewTimer)
        if (pollTimer) clearInterval(pollTimer)
        smEvents.off('org.phone.qr', onQr)
        smEvents.off('org.phone.status', onStatus)
        smEvents.off('org.phone.connected', onConnected)
        try {
          controller.close()
        } catch {}
      }

      req.signal.addEventListener('abort', cleanup, { once: true })

      if (resolvedPhone.isReady && resolvedPhone.orgPhone) {
        send('connected', {
          phoneId: targetPhoneId,
          orgPhone: resolvedPhone.orgPhone,
          displayName: resolvedPhone.displayName ?? null,
        })
        cleanup()
        return
      }

      send('status', {
        phoneId: targetPhoneId,
        stage: 'initializing',
        message: pairNumber
          ? 'Connecting to WhatsApp to generate your 8-digit pairing code…'
          : 'Starting live encrypted WhatsApp QR session…',
      })

      heartbeatTimer = setInterval(() => {
        sendComment('keepalive')
      }, 4_000)

      renewTimer = setTimeout(() => {
        const cur = sessionService.sessions.get(targetPhoneId)
        if (cur?.pairingStage === 'completing_handshake') {
          setTimeout(() => {
            send('renew', { phoneId: targetPhoneId })
            cleanup()
          }, 5_000)
          return
        }
        send('renew', { phoneId: targetPhoneId })
        cleanup()
      }, 52_000)

      let lastSentQr: string | null = null

      async function onQr(ev: {
        phone_id?: string
        qr_code?: string
        qr_code_data_url?: string | null
      }) {
        if (closed || ev.phone_id !== targetPhoneId || !ev.qr_code) return
        if (ev.qr_code === lastSentQr) return
        lastSentQr = ev.qr_code
        const dataUrl = ev.qr_code_data_url || (await renderQrDataUrl(ev.qr_code))
        if (!dataUrl) return
        send('qr', {
          phoneId: targetPhoneId,
          qr: ev.qr_code,
          dataUrl,
          expiresIn: 25,
        })
      }

      function onStatus(ev: { phone_id?: string; stage?: string; message?: string }) {
        if (closed || ev.phone_id !== targetPhoneId) return
        send('status', {
          phoneId: targetPhoneId,
          stage: ev.stage || 'connecting',
          message: ev.message || 'Connecting to WhatsApp…',
        })
      }

      async function onConnected(ev: {
        phone_id?: string
        org_phone?: string | null
        display_name?: string | null
      }) {
        if (closed || ev.phone_id !== targetPhoneId) return
        await new Promise((r) => setTimeout(r, 850))
        const cur = sessionService.sessions.get(targetPhoneId)
        await cur?.flushAuthSaves?.().catch(() => {})
        send('connected', {
          phoneId: targetPhoneId,
          orgPhone: ev.org_phone ?? cur?.orgPhone ?? null,
          displayName: ev.display_name ?? cur?.displayName ?? null,
        })
        cleanup()
      }

      const workerStatus = isDedicatedWorkerProcess()
        ? { online: false }
        : await getActiveWorkerStatus()

      if (workerStatus.online) {
        if (pairNumber) {
          try {
            const code = await sessionService.requestPairingCode(targetPhoneId, pairNumber, org.id)
            send('pairing_code', { phoneId: targetPhoneId, code })
          } catch (err) {
            send('error', {
              phoneId: targetPhoneId,
              message: err instanceof Error ? err.message : 'Could not request pairing code',
            })
          }
        } else {
          await dispatchWorkerCommand({
            orgId: org.id,
            phoneId: targetPhoneId,
            action: 'start_session',
            payload: {},
            timeoutMs: 5_000,
          }).catch(() => {})
        }

        pollTimer = setInterval(async () => {
          if (closed) return
          const row = await prisma.wa_phone
            .findUnique({ where: { phoneId: targetPhoneId } })
            .catch(() => null)
          if (!row) return
          if (row.isReady) {
            send('connected', {
              phoneId: targetPhoneId,
              orgPhone: row.orgPhone,
              displayName: row.displayName ?? null,
            })
            cleanup()
            return
          }
          if (!pairNumber && row.qrCode && row.qrCode !== lastSentQr) {
            lastSentQr = row.qrCode
            const dataUrl = await renderQrDataUrl(row.qrCode)
            if (dataUrl) {
              send('qr', {
                phoneId: targetPhoneId,
                qr: row.qrCode,
                dataUrl,
                expiresIn: 25,
              })
            }
          }
        }, 1_200)
        return
      }

      smEvents.on('org.phone.qr', onQr)
      smEvents.on('org.phone.status', onStatus)
      smEvents.on('org.phone.connected', onConnected)

      try {
        const existingMem = sessionService.sessions.get(targetPhoneId)
        if (existingMem?.state === 'connected') {
          send('connected', {
            phoneId: targetPhoneId,
            orgPhone: existingMem.orgPhone,
            displayName: existingMem.displayName ?? null,
          })
          cleanup()
          return
        }

        if (!existingMem || !existingMem.sock || existingMem.state === 'disconnected') {
          await sessionService.startSession(targetPhoneId, org.id, resolvedPhone.orgPhone ?? null)
        } else if (!pairNumber && existingMem.qrCode) {
          const dataUrl =
            existingMem.qrDataUrl || (await renderQrDataUrl(existingMem.qrCode))
          if (dataUrl) {
            lastSentQr = existingMem.qrCode
            send('qr', {
              phoneId: targetPhoneId,
              qr: existingMem.qrCode,
              dataUrl,
              expiresIn: 25,
            })
          }
        }

        if (pairNumber) {
          try {
            const code = await sessionService.requestPairingCode(targetPhoneId, pairNumber, org.id)
            send('pairing_code', { phoneId: targetPhoneId, code })
            send('status', {
              phoneId: targetPhoneId,
              stage: 'waiting_for_code',
              message:
                'Enter this 8-character code on your phone (WhatsApp → Linked Devices → Link with phone number). Keep this window open!',
            })
          } catch (err) {
            send('error', {
              phoneId: targetPhoneId,
              message: err instanceof Error ? err.message : 'Failed to request pairing code',
            })
          }
        }
      } catch (err) {
        send('error', {
          phoneId: targetPhoneId,
          message: err instanceof Error ? err.message : 'Failed to start WhatsApp session',
        })
        cleanup()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}
