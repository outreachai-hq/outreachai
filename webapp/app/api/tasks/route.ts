import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const VALID_TASK_TYPES = new Set(['call', 'email', 'linkedin', 'custom'])
const LEAD_PREFIX_RE = /^\[Lead:\s*([^\]]+)\]\s*([\s\S]*)$/

interface RawTask {
  id: string
  userId: string
  leadId: string | null
  campaignId: string | null
  type: string
  title: string
  notes: string | null
  dueAt: Date | null
  completedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

async function enrichTasks(userId: string, tasks: RawTask[]) {
  const leadIds = Array.from(new Set(tasks.map((t) => t.leadId).filter((v): v is string => Boolean(v))))
  const campaignIds = Array.from(
    new Set(tasks.map((t) => t.campaignId).filter((v): v is string => Boolean(v))),
  )

  const [leads, campaigns] = await Promise.all([
    leadIds.length > 0
      ? prisma.lead.findMany({
          where: { id: { in: leadIds }, leadList: { userId } },
          select: { id: true, firstName: true, lastName: true, company: true },
        })
      : Promise.resolve([]),
    campaignIds.length > 0
      ? prisma.campaign.findMany({
          where: { id: { in: campaignIds }, userId },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ])

  const leadMap = new Map(leads.map((l) => [l.id, l]))
  const campaignMap = new Map(campaigns.map((c) => [c.id, c]))

  return tasks.map((t) => {
    const lead = t.leadId ? leadMap.get(t.leadId) : undefined
    const campaign = t.campaignId ? campaignMap.get(t.campaignId) : undefined

    let leadName: string | null = lead
      ? [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || null
      : null
    const leadCompany: string | null = lead?.company ?? null
    let cleanNotes = t.notes

    if (t.notes) {
      const m = LEAD_PREFIX_RE.exec(t.notes)
      if (m) {
        if (!leadName) {
          leadName = m[1].trim() || null
        }
        cleanNotes = m[2].trim() || null
      }
    }

    return {
      ...t,
      notes: cleanNotes,
      leadName,
      leadCompany,
      campaignName: campaign?.name ?? null,
    }
  })
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const tab = req.nextUrl.searchParams.get('tab') // today | upcoming | completed
  const now = new Date()
  const todayEnd = new Date(now)
  todayEnd.setHours(23, 59, 59, 999)

  let where: Prisma.TaskWhereInput = { userId: session.user.id }

  if (tab === 'today') {
    where = {
      userId: session.user.id,
      completedAt: null,
      OR: [{ dueAt: null }, { dueAt: { lte: todayEnd } }],
    }
  } else if (tab === 'upcoming') {
    where = {
      userId: session.user.id,
      completedAt: null,
      dueAt: { gt: todayEnd },
    }
  } else if (tab === 'completed') {
    where = {
      userId: session.user.id,
      completedAt: { not: null },
    }
  }

  const tasks = await prisma.task.findMany({
    where,
    orderBy: [{ dueAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
  })

  const enriched = await enrichTasks(session.user.id, tasks)
  return NextResponse.json(enriched)
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const rawTitle = typeof body.title === 'string' ? body.title.trim() : ''
  if (!rawTitle) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 })
  }

  const taskType = body.type !== undefined && body.type !== null ? String(body.type) : 'custom'
  if (!VALID_TASK_TYPES.has(taskType)) {
    return NextResponse.json({ error: 'Invalid task type' }, { status: 400 })
  }

  let parsedDueAt: Date | null = null
  if (body.dueAt !== undefined && body.dueAt !== null && String(body.dueAt).trim() !== '') {
    const d = new Date(body.dueAt)
    if (isNaN(d.getTime())) {
      return NextResponse.json({ error: 'Invalid due date' }, { status: 400 })
    }
    parsedDueAt = d
  }

  let resolvedLeadId: string | null =
    typeof body.leadId === 'string' && body.leadId.trim() ? body.leadId.trim() : null
  const rawLeadName = typeof body.leadName === 'string' ? body.leadName.trim() : ''
  let notesToSave: string | null =
    typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null

  if (!resolvedLeadId && rawLeadName) {
    const tokens = rawLeadName.split(/\s+/).filter(Boolean)
    const matchedLead = await prisma.lead.findFirst({
      where: {
        leadList: { userId: session.user.id },
        OR: [
          ...(tokens.length >= 2
            ? [
                {
                  AND: [
                    { firstName: { equals: tokens[0], mode: 'insensitive' as const } },
                    {
                      lastName: {
                        contains: tokens.slice(1).join(' '),
                        mode: 'insensitive' as const,
                      },
                    },
                  ],
                },
              ]
            : []),
          { firstName: { contains: rawLeadName, mode: 'insensitive' } },
          { lastName: { contains: rawLeadName, mode: 'insensitive' } },
          { email: { equals: rawLeadName, mode: 'insensitive' } },
          { company: { contains: rawLeadName, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
    })

    if (matchedLead) {
      resolvedLeadId = matchedLead.id
    } else {
      notesToSave = notesToSave ? `[Lead: ${rawLeadName}] ${notesToSave}` : `[Lead: ${rawLeadName}]`
    }
  }

  const campaignId =
    typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : null

  const task = await prisma.task.create({
    data: {
      userId: session.user.id,
      type: taskType,
      title: rawTitle,
      notes: notesToSave,
      dueAt: parsedDueAt,
      leadId: resolvedLeadId,
      campaignId,
    },
  })

  const [enriched] = await enrichTasks(session.user.id, [task])
  return NextResponse.json(enriched, { status: 201 })
}
