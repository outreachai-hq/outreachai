import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { validateTriggerKey, validateWorkflowActions } from '@/lib/workflowCatalog'

// GET — list user's workflows, ordered by createdAt desc
export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id

  const workflows = await prisma.workflow.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json({ workflows })
}

// POST { name, triggerKey (or trigger), conditions?, actions, description? } — create workflow
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id

  const body = await req.json().catch(() => ({}))
  const { name, conditions, actions, description } = body

  if (typeof name !== 'string' || !name.trim()) {
    return NextResponse.json({ error: 'name is required' }, { status: 400 })
  }

  const trigCheck = validateTriggerKey(body.triggerKey ?? body.trigger)
  if (!trigCheck.ok) {
    return NextResponse.json({ error: trigCheck.error }, { status: 400 })
  }

  const actCheck = validateWorkflowActions(actions)
  if (!actCheck.ok) {
    return NextResponse.json({ error: actCheck.error }, { status: 400 })
  }

  if (conditions !== undefined && !Array.isArray(conditions)) {
    return NextResponse.json({ error: 'conditions must be an array' }, { status: 400 })
  }

  const workflow = await prisma.workflow.create({
    data: {
      userId,
      name: name.trim(),
      description: typeof description === 'string' && description.trim() ? description.trim() : null,
      triggerKey: trigCheck.triggerKey,
      conditions: (conditions ?? []) as Prisma.InputJsonValue,
      actions: actCheck.actions as unknown as Prisma.InputJsonValue,
    },
  })

  return NextResponse.json({ workflow }, { status: 201 })
}
