import { NextRequest, NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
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

function validateDurationSec(
  val: unknown,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (val === null || val === undefined) {
    return { ok: true, value: null }
  }
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 86400) {
    return { ok: false, error: 'durationSec must be a non-negative integer' }
  }
  return { ok: true, value: val }
}

function validateOutcome(
  val: unknown,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (val === null || val === undefined || val === '') {
    return { ok: true, value: null }
  }
  if (typeof val !== 'string' || !VALID_OUTCOMES.has(val)) {
    return { ok: false, error: 'Invalid call outcome' }
  }
  return { ok: true, value: val }
}

interface RawCall {
  id: string
  userId: string
  leadId: string | null
  contactId: string | null
  campaignId: string | null
  phoneNumberId: string | null
  fromNumber: string | null
  toNumber: string
  direction: string
  status: string
  durationSec: number | null
  notes: string | null
  outcome: string | null
  startedAt: Date
  endedAt: Date | null
  createdAt: Date
}

async function attachContactNames(userId: string, calls: RawCall[]) {
  const leadIds = Array.from(new Set(calls.map((c) => c.leadId).filter((v): v is string => Boolean(v))))
  const contactIds = Array.from(
    new Set(calls.map((c) => c.contactId).filter((v): v is string => Boolean(v))),
  )

  const [leads, contacts] = await Promise.all([
    leadIds.length > 0
      ? prisma.lead.findMany({
          where: { id: { in: leadIds }, leadList: { userId } },
          select: { id: true, firstName: true, lastName: true, company: true },
        })
      : Promise.resolve([]),
    contactIds.length > 0
      ? prisma.contact.findMany({
          where: { id: { in: contactIds }, userId },
          select: { id: true, name: true, company: true },
        })
      : Promise.resolve([]),
  ])

  const leadMap = new Map(leads.map((l) => [l.id, l]))
  const contactMap = new Map(contacts.map((c) => [c.id, c]))

  return calls.map((call) => {
    const contact = call.contactId ? contactMap.get(call.contactId) : undefined
    const lead = call.leadId ? leadMap.get(call.leadId) : undefined
    const contactName =
      contact?.name ??
      (lead ? [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || null : null)
    const contactCompany = contact?.company ?? lead?.company ?? null
    return {
      ...call,
      contactName,
      contactCompany,
    }
  })
}

export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const rawLimit = Number(searchParams.get('limit') ?? 50)
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 200) : 50
  const cursor = searchParams.get('cursor')
  const direction = searchParams.get('direction')
  const outcome = searchParams.get('outcome')
  const q = searchParams.get('q')?.trim() ?? ''

  const where: Prisma.CallWhereInput = { userId: session.user.id }

  if (direction && VALID_DIRECTIONS.has(direction)) {
    where.direction = direction
  }

  if (outcome) {
    if (outcome === 'none') {
      where.outcome = null
    } else if (VALID_OUTCOMES.has(outcome)) {
      where.outcome = outcome
    }
  }

  if (q) {
    const [matchingLeads, matchingContacts] = await Promise.all([
      prisma.lead.findMany({
        where: {
          leadList: { userId: session.user.id },
          OR: [
            { firstName: { contains: q, mode: 'insensitive' } },
            { lastName: { contains: q, mode: 'insensitive' } },
            { company: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      }),
      prisma.contact.findMany({
        where: {
          userId: session.user.id,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { company: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      }),
    ])

    const orClauses: Prisma.CallWhereInput[] = [
      { toNumber: { contains: q, mode: 'insensitive' } },
      { notes: { contains: q, mode: 'insensitive' } },
    ]
    if (matchingLeads.length > 0) {
      orClauses.push({ leadId: { in: matchingLeads.map((l) => l.id) } })
    }
    if (matchingContacts.length > 0) {
      orClauses.push({ contactId: { in: matchingContacts.map((c) => c.id) } })
    }
    where.OR = orClauses
  }

  const rawCalls = await prisma.call.findMany({
    where,
    orderBy: { startedAt: 'desc' },
    take: limit,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  })

  const calls = await attachContactNames(session.user.id, rawCalls)

  return NextResponse.json({
    calls,
    nextCursor: rawCalls.length === limit ? rawCalls[rawCalls.length - 1]?.id : null,
  })
}

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { toNumber, leadId, contactId, durationSec, notes, outcome, direction } = body as Record<
    string,
    unknown
  >

  const trimmedNumber = typeof toNumber === 'string' ? toNumber.trim() : ''
  if (!trimmedNumber) {
    return NextResponse.json({ error: 'Valid phone number is required' }, { status: 400 })
  }

  const normalizedDirection =
    direction === undefined || direction === null ? 'outbound' : direction
  if (typeof normalizedDirection !== 'string' || !VALID_DIRECTIONS.has(normalizedDirection)) {
    return NextResponse.json(
      { error: 'direction must be outbound or inbound' },
      { status: 400 },
    )
  }

  const durCheck = validateDurationSec(durationSec)
  if (!durCheck.ok) {
    return NextResponse.json({ error: durCheck.error }, { status: 400 })
  }

  const outcomeCheck = validateOutcome(outcome)
  if (!outcomeCheck.ok) {
    return NextResponse.json({ error: outcomeCheck.error }, { status: 400 })
  }

  if (notes !== undefined && notes !== null && typeof notes !== 'string') {
    return NextResponse.json({ error: 'notes must be a string' }, { status: 400 })
  }
  const normalizedNotes =
    typeof notes === 'string' && notes.trim() !== '' ? notes.trim() : null

  const safeLeadId = typeof leadId === 'string' && leadId.trim() ? leadId.trim() : null
  const safeContactId =
    typeof contactId === 'string' && contactId.trim() ? contactId.trim() : null

  const derivedStatus = deriveCallStatus(outcomeCheck.value, durCheck.value)

  try {
    const created = await prisma.call.create({
      data: {
        userId: session.user.id,
        toNumber: trimmedNumber,
        leadId: safeLeadId,
        contactId: safeContactId,
        durationSec: durCheck.value,
        notes: normalizedNotes,
        outcome: outcomeCheck.value,
        direction: normalizedDirection,
        status: derivedStatus,
      },
    })

    const [call] = await attachContactNames(session.user.id, [created])
    return NextResponse.json({ call }, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Failed to create call log' }, { status: 400 })
  }
}
