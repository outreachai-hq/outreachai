import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import {
  acquirePhoneSocketLease,
  buildWaMeUrl,
  dispatchWorkerCommand,
  getActiveWorkerStatus,
  getMediaAssetByToken,
  resolveVaultBufferFromUrl,
  storeMediaAsset,
} from '@/lib/whatsapp'

const mockPrisma = prisma as unknown as {
  wa_media_asset: {
    create: ReturnType<typeof vi.fn>
    findUnique: ReturnType<typeof vi.fn>
  }
  wa_worker_node: {
    findFirst: ReturnType<typeof vi.fn>
  }
  wa_phone: {
    updateMany: ReturnType<typeof vi.fn>
  }
  wa_worker_command: {
    create: ReturnType<typeof vi.fn>
    findUnique: ReturnType<typeof vi.fn>
  }
}

describe('WhatsApp 24/7 Worker Command Bus & Zero-Config Media Vault', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('stores <= 4 MB PDF / PTT media in PostgreSQL Media Vault and validates capability tokens', async () => {
    const sampleBuf = Buffer.from('PDF-binary-content', 'utf8')
    mockPrisma.wa_media_asset.create.mockImplementation(async ({ data }) => ({
      id: 'asset_123',
      ...data,
      createdAt: new Date(),
    }))

    const stored = await storeMediaAsset({
      orgId: 'org_1',
      direction: 'outbound',
      mediaType: 'document',
      fileName: 'pitch-deck.pdf',
      mimeType: 'application/pdf',
      buffer: sampleBuf,
      originHint: 'https://outreachai.in',
    })

    expect(stored.id).toBe('asset_123')
    expect(stored.publicUrl).toBe(
      `https://outreachai.in/api/v2/wa/media/asset_123/${stored.accessToken}`,
    )

    mockPrisma.wa_media_asset.findUnique.mockResolvedValue({
      id: 'asset_123',
      orgId: 'org_1',
      accessToken: stored.accessToken,
      mediaType: 'document',
      fileName: 'pitch-deck.pdf',
      mimeType: 'application/pdf',
      sizeBytes: sampleBuf.byteLength,
      dataBase64: sampleBuf.toString('base64'),
    })

    const valid = await getMediaAssetByToken('asset_123', stored.accessToken)
    expect(valid?.fileName).toBe('pitch-deck.pdf')

    const wrongToken = await getMediaAssetByToken('asset_123', '0'.repeat(stored.accessToken.length))
    expect(wrongToken).toBeNull()

    const directBuf = await resolveVaultBufferFromUrl(stored.publicUrl)
    expect(directBuf?.buffer.toString('utf8')).toBe('PDF-binary-content')
  })

  it('appends hosted media preview link to wa.me URL when falling back on serverless', () => {
    const url = buildWaMeUrl('919876543210', 'Hi Marcus!', {
      mediaUrl: 'https://outreachai.in/api/v2/wa/media/a1/tok1',
      mediaType: 'ptt',
      mediaFilename: 'intro.ogg',
    })
    const decoded = decodeURIComponent(url.replace('https://wa.me/919876543210?text=', ''))
    expect(decoded).toContain('Hi Marcus!')
    expect(decoded).toContain('Voice Note (intro.ogg): https://outreachai.in/api/v2/wa/media/a1/tok1')
  })

  it('reports active 24/7 worker status, enforces single-leader 440 socket lease, and resolves command bus results', async () => {
    const now = new Date()
    mockPrisma.wa_worker_node.findFirst.mockResolvedValue({
      workerId: 'worker_prod_1',
      hostname: 'wa-worker-1',
      pid: 42,
      version: '1.0.0',
      status: 'online',
      connectedPhones: 2,
      processedCommands: 19,
      startedAt: new Date(now.getTime() - 120_000),
      lastHeartbeatAt: now,
      leaseExpiresAt: new Date(now.getTime() + 30_000),
    })

    const status = await getActiveWorkerStatus()
    expect(status.online).toBe(true)
    expect(status.mode).toBe('dedicated_worker')
    expect(status.worker?.connectedPhones).toBe(2)

    mockPrisma.wa_phone.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
    expect(await acquirePhoneSocketLease('phone_1', 'worker_prod_1')).toBe(true)
    expect(await acquirePhoneSocketLease('phone_1', 'worker_competing_2')).toBe(false)

    mockPrisma.wa_worker_command.create.mockResolvedValue({ id: 'cmd_99' })
    mockPrisma.wa_worker_command.findUnique.mockResolvedValue({
      id: 'cmd_99',
      status: 'completed',
      result: { message_id: 'wamid_live_001' },
      error: null,
    })

    const res = await dispatchWorkerCommand<{ message_id: string }>({
      orgId: 'org_1',
      phoneId: 'phone_1',
      action: 'send_text',
      payload: { chatId: '919876543210@s.whatsapp.net', message: 'Hello via 24/7 worker!' },
      timeoutMs: 2_000,
    })
    expect(res).toEqual({
      executed: true,
      result: { message_id: 'wamid_live_001' },
    })
  })
})
