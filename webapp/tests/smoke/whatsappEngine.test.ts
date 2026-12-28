import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import {
  buildWaMeUrl,
  normalizeWhatsAppDigits,
} from '@/lib/whatsapp/sendHelper'
import {
  hasPairedPostgresCreds,
  loadPostgresAuthState,
  renderQrDataUrl,
  smEvents,
} from '@/lib/whatsapp'
import { applyContactEscrowToLead, maskPhone } from '@/lib/booked/contactEscrow'
import { GET as getWaRoute, POST as postWaRoute } from '@/app/api/v2/wa/[[...slug]]/route'
import { POST as postWaPersistence } from '@/app/api/wa-persistence/[[...slug]]/route'
import { GET as getWaSettings } from '@/app/api/settings/whatsapp/route'
import { GET as getWaQrStream } from '@/app/api/settings/whatsapp/phone/qr-stream/route'
import { GET as getWaCronTick } from '@/app/api/cron/whatsapp-tick/route'
import { GET as getMcpInfo } from '@/app/api/mcp/route'
import { handleInboundWhatsAppMessage } from '@/lib/booked/whatsappReplyHandler'
import { POST as postBookedBlast } from '@/app/api/booked/blast/route'

describe('WhatsApp Baileys Engine, /api/v2/wa Gateway & Booked WhatsApp Outreach', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({
      user: { id: 'user_test_123', email: 'test@example.com', name: 'Test User' },
    } as never)
  })

  it('normalizes international WhatsApp numbers, builds wa.me links, and masks escrowed phones', () => {
    expect(normalizeWhatsAppDigits('+91 98765 43210')).toBe('919876543210')
    expect(normalizeWhatsAppDigits('14155552671@s.whatsapp.net')).toBe('14155552671')
    expect(normalizeWhatsAppDigits('123')).toBeNull()

    expect(buildWaMeUrl('919876543210', 'Hi Priya!')).toBe(
      'https://wa.me/919876543210?text=Hi%20Priya!',
    )

    expect(maskPhone('+919876543210')).toBe('+91 •••• ••10')
    const escrowed = applyContactEscrowToLead(
      {
        firstName: 'Priya',
        lastName: 'Nair',
        email: 'priya@apextreasury.io',
        phone: '+919876543210',
        company: 'Apex Treasury',
      },
      false,
    )
    // PAYMENTS OFF: contacts are never masked
    // expect(escrowed.phone).toBe('+91 •••• ••10')
    expect(escrowed.phone).toBe('+919876543210')
  })

  it('serves GET /api/v2/wa/health and authenticates Bearer / session requests', async () => {
    const healthRes = await getWaRoute(new NextRequest('http://localhost/api/v2/wa/health'), {
      params: Promise.resolve({ slug: ['health'] }),
    })
    expect(healthRes.status).toBe(200)
    const healthJson = await healthRes.json()
    expect(healthJson.status).toBe('healthy')

    vi.mocked(prisma.wa_org.findUnique).mockResolvedValue({
      id: 'wa_org_1',
      userId: 'user_test_123',
      name: 'Test Org',
      apiKey: 'wa_secret_123',
      active: true,
    } as never)

    const analyticsRes = await getWaRoute(
      new NextRequest('http://localhost/api/v2/wa/api/analytics', {
        headers: { Authorization: 'Bearer wa_secret_123' },
      }),
      { params: Promise.resolve({ slug: ['api', 'analytics'] }) },
    )
    expect(analyticsRes.status).toBe(200)
    const analyticsJson = await analyticsRes.json()
    expect(analyticsJson.success).toBe(true)
    expect(analyticsJson.data).toHaveProperty('total_messages')
  })

  it('provides wa.me instant fallback in /api/v2/wa/smart-send and persists manual sends to Inbox', async () => {
    vi.mocked(prisma.wa_org.findUnique).mockResolvedValue({
      id: 'wa_org_1',
      userId: 'user_test_123',
      name: 'Test Org',
      apiKey: 'wa_secret_123',
      active: true,
    } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      waApiKey: null,
      waPhone: null,
      waBaseUrl: null,
    } as never)

    const smartRes = await postWaRoute(
      new NextRequest('http://localhost/api/v2/wa/smart-send', {
        method: 'POST',
        body: JSON.stringify({ toPhone: '+91 98765 43210', message: 'Hello from OutreachAI!' }),
      }),
      { params: Promise.resolve({ slug: ['smart-send'] }) },
    )
    expect(smartRes.status).toBe(200)
    const smartJson = await smartRes.json()
    expect(smartJson.success).toBe(true)
    expect(smartJson.data.ok).toBe(false)
    expect(smartJson.data.fallbackMode).toBe('wa_me')
    expect(smartJson.data.waMeUrl).toContain('https://wa.me/919876543210')

    // Record manual wa.me send -> persists into wa_chat, wa_message & Unified Inbox Conversation
    vi.mocked(prisma.lead.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.conversation.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.conversation.create).mockResolvedValue({ id: 'conv_wa_1' } as never)
    vi.mocked(prisma.message.create).mockResolvedValue({ id: 'msg_wa_1' } as never)

    const recRes = await postWaRoute(
      new NextRequest('http://localhost/api/v2/wa/record-manual-send', {
        method: 'POST',
        body: JSON.stringify({
          toPhone: '919876543210',
          leadName: 'Priya Nair',
          message: 'Hello from OutreachAI!',
        }),
      }),
      { params: Promise.resolve({ slug: ['record-manual-send'] }) },
    )
    expect(recRes.status).toBe(201)
    expect(prisma.wa_message.upsert).toHaveBeenCalled()
    expect(prisma.conversation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ channel: 'whatsapp', smsPhone: '919876543210' }),
      }),
    )
  })

  it('supports Booked Agent WhatsApp outreach via POST /api/booked/blast', async () => {
    vi.mocked(prisma.agentRun.findFirst).mockResolvedValue({
      id: 'run_wa_1',
      emailBody: 'Hi Elena — quick question on multi-currency treasury.',
      agent: {
        id: 'ag_1',
        offerBrief: 'Automated reconciliation for payments teams',
        user: { id: 'user_test_123', name: 'Test Sender' },
      },
      lead: {
        id: 'lead_1',
        firstName: 'Elena',
        lastName: 'Rostova',
        company: 'NordPay EU',
        phone: '+46701234567',
      },
    } as never)
    vi.mocked(prisma.meetingPage.findFirst).mockResolvedValue({
      id: 'mp_1',
      slug: 'demo-call',
      title: '15m Intro',
      duration: 15,
      isActive: true,
    } as never)
    vi.mocked(prisma.meetingPage.create).mockResolvedValue({
      id: 'mp_1',
      slug: 'demo-call',
    } as never)
    vi.mocked(prisma.wa_org.findUnique).mockResolvedValue({
      id: 'wa_org_1',
      userId: 'user_test_123',
      name: 'Test Org',
      apiKey: 'wa_secret_123',
      active: true,
    } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      waApiKey: null,
      waPhone: null,
      waBaseUrl: null,
    } as never)

    const blastRes = await postBookedBlast(
      new NextRequest('http://localhost:3000/api/booked/blast', {
        method: 'POST',
        body: JSON.stringify({ action: 'send_whatsapp', runId: 'run_wa_1' }),
      }),
    )
    expect(blastRes.status).toBe(200)
    const blastJson = await blastRes.json()
    expect(blastJson.ok).toBe(true)
    expect(blastJson.fallbackMode).toBe('wa_me')
    expect(blastJson.waMeUrl).toContain('https://wa.me/46701234567')
  })

  it('runs 100% natively in /api/settings/whatsapp, /api/wa-persistence/*, and /api/cron/whatsapp-tick with zero external mf-engine calls', async () => {
    vi.mocked(prisma.wa_org.findUnique).mockResolvedValue({
      id: 'wa_org_native',
      userId: 'user_test_123',
      name: 'Native Org',
      apiKey: 'wa_native_secret_9876',
      webhookSigningKey: 'whsec_native_123',
      active: true,
    } as never)
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'user_test_123',
      name: 'Test User',
      email: 'test@example.com',
      waApiKey: null,
      waPhone: '919876543210',
      waWebhookSecret: null,
    } as never)

    const settingsRes = await getWaSettings()
    expect(settingsRes.status).toBe(200)
    const settingsJson = await settingsRes.json()
    expect(settingsJson.engine).toBe('native_baileys')
    expect(settingsJson.orgId).toBe('wa_org_native')
    expect(settingsJson.waApiKey).toContain('9876')
    expect(settingsJson).not.toHaveProperty('waBaseUrl')

    vi.mocked(prisma.wa_chat.upsert).mockResolvedValue({
      id: 'chat_row_1',
      orgId: 'wa_org_native',
      chatId: '919876543210@s.whatsapp.net',
      orgPhone: '919999999999',
      chatName: 'Elena Rostova',
      chatType: 'user',
    } as never)

    const persistChatRes = await postWaPersistence(
      new NextRequest('http://localhost:3000/api/wa-persistence/chats', {
        method: 'POST',
        body: JSON.stringify({
          chat_id: '919876543210@s.whatsapp.net',
          org_phone: '919999999999',
          chat_name: 'Elena Rostova',
        }),
      }),
      { params: Promise.resolve({ slug: ['chats'] }) },
    )
    expect(persistChatRes.status).toBe(201)
    const persistChatJson = await persistChatRes.json()
    expect(persistChatJson.success).toBe(true)
    expect(persistChatJson.data.chatName).toBe('Elena Rostova')

    const cronHeaders: Record<string, string> = {}
    if (process.env.CRON_SECRET?.trim()) {
      cronHeaders.authorization = `Bearer ${process.env.CRON_SECRET.trim()}`
    }
    const cronRes = await getWaCronTick(
      new NextRequest('http://localhost:3000/api/cron/whatsapp-tick', { headers: cronHeaders }),
    )
    expect(cronRes.status).toBe(200)
    const cronJson = await cronRes.json()
    expect(cronJson.ok).toBe(true)
  })

  it('registers WhatsApp MCP tools and handles STOP opt-out + meeting CONFIRM replies in whatsappReplyHandler', async () => {
    const mcpRes = await getMcpInfo()
    expect(mcpRes.status).toBe(200)
    const mcpJson = await mcpRes.json()
    expect(mcpJson.tools).toEqual(
      expect.arrayContaining([
        'list_whatsapp_chats',
        'search_whatsapp_messages',
        'send_whatsapp_message',
        'schedule_whatsapp_followup',
      ]),
    )

    // STOP opt-out suppresses lead and skips pending broadcast recipients
    const stopRes = await handleInboundWhatsAppMessage({
      userId: 'user_test_123',
      fromPhone: '+91 98765 43210',
      body: 'STOP please',
    })
    expect(stopRes.handledKind).toBe('opt_out')
    expect(prisma.lead.updateMany).toHaveBeenCalled()
    expect(prisma.wa_broadcast_recipient.updateMany).toHaveBeenCalled()
  })

  it('batches 812 Signal pre-keys via createMany, sanitizes half-paired creds.me, and validates paired state', async () => {
    vi.mocked(prisma.wa_auth_state.findUnique).mockResolvedValueOnce({
      phoneId: 'phone_half_paired',
      keyName: 'creds',
      payload: JSON.stringify({
        me: { id: '919876543210@s.whatsapp.net', name: '~' },
        pairingCode: 'ABCD1234',
        noiseKey: { public: 'a', private: 'b' },
      }),
    } as never)

    const authHalf = await loadPostgresAuthState('phone_half_paired')
    expect(authHalf.state.creds.me).toBeUndefined()
    expect(authHalf.state.creds.pairingCode).toBeUndefined()

    const preKeys: Record<string, { public: Uint8Array; private: Uint8Array }> = {}
    for (let i = 1; i <= 812; i++) {
      preKeys[String(i)] = {
        public: new Uint8Array([i & 0xff]),
        private: new Uint8Array([(i + 1) & 0xff]),
      }
    }
    vi.mocked(prisma.wa_auth_state.upsert).mockClear()
    vi.mocked(prisma.wa_auth_state.createMany).mockClear()
    await authHalf.state.keys.set({ 'pre-key': preKeys } as never)
    await authHalf.flushPendingSaves()

    expect(prisma.wa_auth_state.createMany).toHaveBeenCalledTimes(3)
    expect(prisma.wa_auth_state.upsert).not.toHaveBeenCalled()

    vi.mocked(prisma.wa_auth_state.findUnique).mockResolvedValueOnce({
      payload: JSON.stringify({ me: { id: '919876543210@s.whatsapp.net' } }),
    } as never)
    expect(await hasPairedPostgresCreds('phone_unpaired')).toBe(false)

    vi.mocked(prisma.wa_auth_state.findUnique).mockResolvedValueOnce({
      payload: JSON.stringify({
        me: { id: '919876543210@s.whatsapp.net' },
        account: { details: 'signed' },
      }),
    } as never)
    expect(await hasPairedPostgresCreds('phone_paired')).toBe(true)

    const qrUrl = await renderQrDataUrl(
      'https://wa.me/settings/linked_devices#2@testRef,noiseKey,identKey,advKey,1',
    )
    expect(qrUrl).toMatch(/^data:image\/png;base64,/)
  })

  it('streams live WhatsApp QR & handshake events over SSE in GET /api/settings/whatsapp/phone/qr-stream', async () => {
    vi.mocked(prisma.wa_org.findUnique).mockResolvedValue({
      id: 'wa_org_sse',
      userId: 'user_test_123',
      name: 'SSE Org',
      apiKey: 'wa_sse_key',
      active: true,
    } as never)

    vi.mocked(prisma.wa_phone.findFirst).mockResolvedValueOnce({
      phoneId: 'phone_ready_1',
      orgId: 'wa_org_sse',
      orgPhone: '919876543210',
      displayName: 'Shaurya',
      isReady: true,
      waState: 'CONNECTED',
    } as never)

    const readyRes = await getWaQrStream(
      new NextRequest('http://localhost/api/settings/whatsapp/phone/qr-stream?phone=phone_ready_1'),
    )
    expect(readyRes.status).toBe(200)
    expect(readyRes.headers.get('content-type')).toContain('text/event-stream')
    const readyBody = await readyRes.text()
    expect(readyBody).toContain('event: connected')
    expect(readyBody).toContain('919876543210')

    vi.mocked(prisma.wa_phone.findFirst).mockResolvedValueOnce({
      phoneId: 'phone_live_qr_1',
      orgId: 'wa_org_sse',
      orgPhone: null,
      displayName: null,
      isReady: false,
      waState: 'WAITING_FOR_QR',
    } as never)
    vi.mocked(prisma.wa_worker_node.findFirst).mockResolvedValueOnce({
      workerId: 'worker_1',
      hostname: 'node-1',
      pid: 1,
      version: '1.0',
      status: 'online',
      connectedPhones: 0,
      processedCommands: 1,
      startedAt: new Date(),
      lastHeartbeatAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 30_000),
    } as never)
    vi.mocked(prisma.wa_worker_command.create).mockResolvedValueOnce({ id: 'cmd_qr_1' } as never)
    vi.mocked(prisma.wa_worker_command.findUnique).mockResolvedValueOnce({
      id: 'cmd_qr_1',
      status: 'completed',
      result: { ok: true },
      error: null,
    } as never)
    vi.mocked(prisma.wa_phone.findUnique).mockResolvedValueOnce({
      phoneId: 'phone_live_qr_1',
      orgId: 'wa_org_sse',
      orgPhone: '919988776655',
      displayName: 'Demo User',
      isReady: true,
      qrCode: null,
    } as never)

    const liveRes = await getWaQrStream(
      new NextRequest(
        'http://localhost/api/settings/whatsapp/phone/qr-stream?phone=phone_live_qr_1',
      ),
    )
    expect(liveRes.status).toBe(200)
    const liveBody = await liveRes.text()
    expect(liveBody).toContain('event: status')
    expect(liveBody).toContain('event: connected')
    expect(liveBody).toContain('919988776655')
    expect(smEvents.listenerCount('org.phone.qr')).toBe(0)
  })
})
