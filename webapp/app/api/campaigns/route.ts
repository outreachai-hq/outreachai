import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET(req?: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const userId = session.user!.id
  const range = req ? new URL(req.url).searchParams.get('range') : null
  const rangeDays = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : null
  const since = rangeDays ? new Date(Date.now() - rangeDays * 86_400_000) : null

  const campaigns = await prisma.campaign.findMany({
    where: {
      userId,
      ...(since
        ? {
            OR: [
              { createdAt: { gte: since } },
              { launchedAt: { gte: since } },
            ],
          }
        : {}),
    },
    include: {
      sequence: { select: { id: true, name: true } },
      leadList: {
        select: {
          id: true,
          name: true,
          leads: {
            select: {
              id: true,
              status: true,
              openCount: true,
              clickCount: true,
            },
          },
        },
      },
      leads: {
        select: {
          id: true,
          status: true,
          lead: {
            select: {
              id: true,
              status: true,
              openCount: true,
              clickCount: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json(
    campaigns.map((c) => {
      const enrolled = Array.isArray(c.leads) ? c.leads : []
      const listLeads = Array.isArray(c.leadList?.leads) ? c.leadList.leads : []

      const leadCount = Math.max(enrolled.length, listLeads.length)
      const sentCount = enrolled.filter((l) => l.status !== 'pending').length
      const repliedCount = enrolled.filter(
        (l) => l.status === 'replied' || l.lead?.status === 'replied'
      ).length
      const openedCount =
        enrolled.length > 0
          ? enrolled.filter(
              (l) =>
                (l.lead?.openCount ?? 0) > 0 ||
                l.status === 'opened' ||
                l.lead?.status === 'opened'
            ).length
          : listLeads.filter((l) => (l.openCount ?? 0) > 0 || l.status === 'opened').length
      const clickedCount =
        enrolled.length > 0
          ? enrolled.filter(
              (l) =>
                (l.lead?.clickCount ?? 0) > 0 ||
                l.status === 'clicked' ||
                l.lead?.status === 'clicked'
            ).length
          : listLeads.filter((l) => (l.clickCount ?? 0) > 0 || l.status === 'clicked').length

      return {
        id: c.id,
        name: c.name,
        status: c.status,
        launchedAt: c.launchedAt,
        createdAt: c.createdAt,
        sequenceName: c.sequence.name,
        sequenceId: c.sequence.id,
        leadListName: c.leadList.name,
        leadListId: c.leadList.id,
        leadCount,
        sentCount,
        repliedCount,
        openedCount,
        clickedCount,
        leads: enrolled.map((l) => ({ id: l.id, status: l.status })),
      }
    })
  )
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { name, sequenceId: reqSequenceId, leadListId: reqLeadListId } = await req.json()
  if (!name || typeof name !== 'string' || !name.trim()) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 })
  }

  const trimmedName = name.trim()
  const userId = session.user!.id

  // Reuse an existing Sequence / LeadList if owned by the user; otherwise auto-create
  const [existingSequence, existingLeadList] = await Promise.all([
    typeof reqSequenceId === 'string' && reqSequenceId.trim()
      ? prisma.sequence.findFirst({ where: { id: reqSequenceId.trim(), userId } })
      : Promise.resolve(null),
    typeof reqLeadListId === 'string' && reqLeadListId.trim()
      ? prisma.leadList.findFirst({ where: { id: reqLeadListId.trim(), userId } })
      : Promise.resolve(null),
  ])

  const [sequence, leadList] = await Promise.all([
    existingSequence
      ? Promise.resolve(existingSequence)
      : prisma.sequence.create({
          data: {
            userId,
            name: `${trimmedName} Sequence`,
            steps: [],
            active: false,
          },
        }),
    existingLeadList
      ? Promise.resolve(existingLeadList)
      : prisma.leadList.create({
          data: {
            userId,
            name: `${trimmedName} Leads`,
          },
        }),
  ])

  const campaign = await prisma.campaign.create({
    data: {
      userId,
      name: trimmedName,
      sequenceId: sequence.id,
      leadListId: leadList.id,
      status: 'draft',
    },
    include: {
      sequence: { select: { id: true, name: true } },
      leadList: { select: { id: true, name: true } },
    },
  })

  return NextResponse.json(
    {
      ...campaign,
      sequenceId: sequence.id,
      leadListId: leadList.id,
    },
    { status: 201 }
  )
}
