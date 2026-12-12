import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function GET() {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const campaigns = await prisma.campaign.findMany({
    where: { userId: session.user!.id },
    include: {
      sequence: { select: { id: true, name: true } },
      leadList: { select: { id: true, name: true } },
      leads: { select: { id: true, status: true } },
    },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json(
    campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      launchedAt: c.launchedAt,
      createdAt: c.createdAt,
      sequenceName: c.sequence.name,
      sequenceId: c.sequence.id,
      leadListName: c.leadList.name,
      leadListId: c.leadList.id,
      leadCount: c.leads.length,
      repliedCount: c.leads.filter((l) => l.status === 'replied').length,
      sentCount: c.leads.filter((l) => l.status !== 'pending').length,
    }))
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
