import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const VALID_DIRECTIONS = new Set(['outbound', 'inbound'])
const VALID_OUTCOMES = new Set([
  'interested',
  'not_interested',
  'callback',
  'left_voicemail',
  'wrong_number',
])

function deriveCallStatus(outcome: string | null, durationSec: number | null): string {
  if (outcome === 'left_voicemail') return 'voicemail'
  if (outcome === 'wrong_number') return 'failed'
  if (durationSec === 0 && !outcome) return 'no_answer'
  return 'completed'
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params

  const call = await prisma.call.findFirst({ where: { id, userId: session.user.id } })
  if (!call) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { toNumber, direction, durationSec, notes, outcome } = body as Record<string, unknown>

  const updateData: {
    toNumber?: string
    direction?: string
    durationSec?: number | null
    notes?: string | null
    outcome?: string | null
    status?: string
  } = {}

  if (toNumber !== undefined) {
    const trimmed = typeof toNumber === 'string' ? toNumber.trim() : ''
    if (!trimmed) {
      return NextResponse.json({ error: 'Valid phone number is required' }, { status: 400 })
    }
    updateData.toNumber = trimmed
  }

  if (direction !== undefined) {
    if (typeof direction !== 'string' || !VALID_DIRECTIONS.has(direction)) {
      return NextResponse.json(
        { error: 'direction must be outbound or inbound' },
        { status: 400 },
      )
    }
    updateData.direction = direction
  }

  if (durationSec !== undefined) {
    if (durationSec === null) {
      updateData.durationSec = null
    } else if (
      typeof durationSec !== 'number' ||
      !Number.isInteger(durationSec) ||
      durationSec < 0 ||
      durationSec > 86400
    ) {
      return NextResponse.json(
        { error: 'durationSec must be a non-negative integer' },
        { status: 400 },
      )
    } else {
      updateData.durationSec = durationSec
    }
  }

  if (outcome !== undefined) {
    if (outcome === null || outcome === '') {
      updateData.outcome = null
    } else if (typeof outcome !== 'string' || !VALID_OUTCOMES.has(outcome)) {
      return NextResponse.json({ error: 'Invalid call outcome' }, { status: 400 })
    } else {
      updateData.outcome = outcome
    }
  }

  if (notes !== undefined) {
    if (notes === null) {
      updateData.notes = null
    } else if (typeof notes !== 'string') {
      return NextResponse.json({ error: 'notes must be a string' }, { status: 400 })
    } else {
      updateData.notes = notes.trim() !== '' ? notes.trim() : null
    }
  }

  const effectiveOutcome =
    updateData.outcome !== undefined ? updateData.outcome : call.outcome
  const effectiveDuration =
    updateData.durationSec !== undefined ? updateData.durationSec : call.durationSec
  updateData.status = deriveCallStatus(effectiveOutcome, effectiveDuration)

  try {
    const updated = await prisma.call.update({
      where: { id },
      data: updateData,
    })

    let contactName: string | null = null
    let contactCompany: string | null = null
    if (updated.contactId) {
      const c = await prisma.contact.findFirst({
        where: { id: updated.contactId, userId: session.user.id },
        select: { name: true, company: true },
      })
      if (c) {
        contactName = c.name
        contactCompany = c.company
      }
    } else if (updated.leadId) {
      const l = await prisma.lead.findFirst({
        where: { id: updated.leadId, leadList: { userId: session.user.id } },
        select: { firstName: true, lastName: true, company: true },
      })
      if (l) {
        contactName = [l.firstName, l.lastName].filter(Boolean).join(' ').trim() || null
        contactCompany = l.company
      }
    }

    return NextResponse.json({ call: { ...updated, contactName, contactCompany } })
  } catch {
    return NextResponse.json({ error: 'Failed to update call log' }, { status: 400 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params

  const call = await prisma.call.findFirst({ where: { id, userId: session.user.id } })
  if (!call) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  await prisma.call.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
