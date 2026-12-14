import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { validateTriggerKey, validateWorkflowActions } from '@/lib/workflowCatalog'

// GET — workflow with last 10 runs
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  const { id } = await params

  const workflow = await prisma.workflow.findFirst({
    where: { id, userId },
    include: {
      runs: {
        orderBy: { createdAt: 'desc' },
        take: 10,
      },
    },
  })

  if (!workflow) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return NextResponse.json({ workflow })
}

// PATCH { name?, active?, triggerKey? (or trigger?), conditions?, actions?, description? }
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  const { id } = await params

  const existing = await prisma.workflow.findFirst({ where: { id, userId } })
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await req.json().catch(() => ({}))
  const data: Record<string, unknown> = {}

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || !body.name.trim()) {
      return NextResponse.json({ error: 'name cannot be empty' }, { status: 400 })
    }
    data.name = body.name.trim()
  }
  if (body.description !== undefined) {
    data.description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
  }
  if (body.active !== undefined) {
    data.active = Boolean(body.active)
  }
  if (body.triggerKey !== undefined || body.trigger !== undefined) {
    const trigCheck = validateTriggerKey(body.triggerKey ?? body.trigger)
    if (!trigCheck.ok) {
      return NextResponse.json({ error: trigCheck.error }, { status: 400 })
    }
    data.triggerKey = trigCheck.triggerKey
  }
  if (body.conditions !== undefined) {
    if (!Array.isArray(body.conditions)) {
      return NextResponse.json({ error: 'conditions must be an array' }, { status: 400 })
    }
    data.conditions = body.conditions
  }
  if (body.actions !== undefined) {
    const actCheck = validateWorkflowActions(body.actions)
    if (!actCheck.ok) {
      return NextResponse.json({ error: actCheck.error }, { status: 400 })
    }
    data.actions = actCheck.actions
  }

  const workflow = await prisma.workflow.update({ where: { id }, data })

  return NextResponse.json({ workflow })
}

// DELETE
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id
  const { id } = await params

  const existing = await prisma.workflow.findFirst({ where: { id, userId } })
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  await prisma.workflow.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
