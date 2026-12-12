import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { suppressAcrossUsers } from '@/lib/suppression'

describe('suppressAcrossUsers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.unsubscribe.upsert).mockResolvedValue({} as never)
  })

  it('suppresses for direct (non-campaign) senders and the explicit owner', async () => {
    // A Booked-agent lead was never in a marketing campaign: before the fix this created no row.
    vi.mocked(prisma.marketingCampaignSend.findMany).mockResolvedValue([])
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([{ userId: 'u-direct' }] as never)

    await suppressAcrossUsers('lead@acme.com', 'u-owner')

    const upserted = vi
      .mocked(prisma.unsubscribe.upsert)
      .mock.calls.map((c) => (c[0] as { create: { userId: string } }).create.userId)
      .sort()
    expect(upserted).toEqual(['u-direct', 'u-owner'])
  })

  it('dedupes users that appear as both campaign and direct senders', async () => {
    vi.mocked(prisma.marketingCampaignSend.findMany).mockResolvedValue([
      { campaign: { userId: 'u1' } },
    ] as never)
    vi.mocked(prisma.emailMessage.findMany).mockResolvedValue([{ userId: 'u1' }] as never)

    await suppressAcrossUsers('lead@acme.com', 'u1')
    expect(prisma.unsubscribe.upsert).toHaveBeenCalledTimes(1)
  })
})
