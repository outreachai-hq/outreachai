import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { applyContactEscrowToLead, isRunContactUnlocked } from '@/lib/booked/contactEscrow'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params

  const list = await prisma.leadList.findFirst({
    where: { id, userId: session.user!.id },
    include: {
      leads: { orderBy: { createdAt: 'desc' } },
    },
  })

  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const leadIds = (list.leads ?? []).map((l) => l.id)
  const runs =
    leadIds.length > 0
      ? await prisma.agentRun
          .findMany({
            where: { leadId: { in: leadIds } },
            select: {
              leadId: true,
              currentStep: true,
              replyClass: true,
              meetingVerified: true,
              outcomes: { select: { type: true, status: true } },
            },
          })
          .catch(() => [])
      : []

  const runByLead = new Map(runs.map((r) => [r.leadId, r]))
  const safeLeads = (list.leads ?? []).map((lead) => {
    const run = runByLead.get(lead.id)
    if (!run) return lead
    const unlocked = isRunContactUnlocked(run)
    if (unlocked) return lead
    return {
      ...applyContactEscrowToLead(lead, false),
      phone: null,
    }
  })

  return NextResponse.json({ ...list, leads: safeLeads })
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params

  const existing = await prisma.leadList.findFirst({ where: { id, userId: session.user!.id } })
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  await prisma.leadList.delete({ where: { id } })

  return NextResponse.json({ success: true })
}
