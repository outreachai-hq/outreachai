import { prisma } from '../prisma'

export async function ensureDefaultPipelineForUser(userId: string) {
  const existing = await prisma.pipeline.findFirst({
    where: { userId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    include: { stages: { orderBy: { position: 'asc' } } },
  })
  if (existing && existing.stages.length > 0) return existing

  const pipeline =
    existing ??
    (await prisma.pipeline.create({
      data: { userId, name: 'Sales Pipeline', isDefault: true },
    }))

  const stageDefs = [
    { name: 'Lead', position: 0, probability: 15, type: 'open', color: '#6b7280' },
    { name: 'Contacted', position: 1, probability: 30, type: 'open', color: '#3b82f6' },
    { name: 'Meeting booked', position: 2, probability: 60, type: 'open', color: '#8b5cf6' },
    { name: 'Meeting held', position: 3, probability: 80, type: 'open', color: '#10b981' },
    { name: 'Closed Won', position: 4, probability: 100, type: 'won', color: '#059669' },
    { name: 'Closed Lost', position: 5, probability: 0, type: 'lost', color: '#ef4444' },
  ]

  await prisma.pipelineStage.createMany({
    data: stageDefs.map((s) => ({ ...s, pipelineId: pipeline.id })),
  })

  return prisma.pipeline.findUniqueOrThrow({
    where: { id: pipeline.id },
    include: { stages: { orderBy: { position: 'asc' } } },
  })
}

export async function upsertBookedDeal(opts: {
  userId: string
  leadName: string
  company?: string | null
  existingDealId?: string | null
  targetStagePattern: RegExp
  fallbackStageName: string
  activityTitle: string
}): Promise<string> {
  const pipeline = await ensureDefaultPipelineForUser(opts.userId)
  let targetStage = pipeline.stages.find((s) => opts.targetStagePattern.test(s.name))

  if (!targetStage) {
    targetStage = await prisma.pipelineStage.create({
      data: {
        pipelineId: pipeline.id,
        name: opts.fallbackStageName,
        position: pipeline.stages.length,
        probability: 65,
        type: 'open',
        color: '#8b5cf6',
      },
    })
  }

  if (opts.existingDealId) {
    const updated = await prisma.deal.update({
      where: { id: opts.existingDealId },
      data: { stageId: targetStage.id },
    })
    await prisma.dealActivity
      .create({
        data: {
          dealId: updated.id,
          userId: opts.userId,
          type: 'stage_change',
          title: opts.activityTitle,
        },
      })
      .catch(() => {})
    return updated.id
  }

  const title = opts.company ? `${opts.leadName} (${opts.company})` : opts.leadName
  const created = await prisma.deal.create({
    data: {
      userId: opts.userId,
      pipelineId: pipeline.id,
      stageId: targetStage.id,
      title,
      probability: targetStage.probability,
      status: 'open',
    },
  })

  await prisma.dealActivity
    .create({
      data: {
        dealId: created.id,
        userId: opts.userId,
        type: 'deal_created',
        title: opts.activityTitle,
      },
    })
    .catch(() => {})

  return created.id
}
