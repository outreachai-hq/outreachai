import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { upsertCompany } from '@/lib/upsertCompany'
import { normalizeCompanyName } from '@/lib/normalizeCompany'

interface LeadImportRow {
  firstName?: string
  first_name?: string
  lastName?: string
  last_name?: string
  email?: string
  phone?: string
  company?: string
  linkedinUrl?: string
  linkedin_url?: string
  headline?: string
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const userId = session.user.id
  const { id } = await params

  const list = await prisma.leadList.findFirst({ where: { id, userId } })
  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const rows: LeadImportRow[] = await req.json()
  if (!Array.isArray(rows) || rows.length === 0) {
    return NextResponse.json({ error: 'Expected non-empty array of leads' }, { status: 400 })
  }

  const validRows = rows.filter((r) => (r.firstName ?? r.first_name ?? '').trim())
  if (validRows.length === 0) {
    return NextResponse.json({ imported: 0, companiesTouched: 0 }, { status: 201 })
  }

  // Upsert unique non-empty companies for this user so leads link to Company accounts
  const uniqueCompanyNames = new Map<string, string>()
  for (const r of validRows) {
    const rawCompany = r.company ? String(r.company).trim() : ''
    if (!rawCompany) continue
    const norm = normalizeCompanyName(rawCompany)
    if (norm && !uniqueCompanyNames.has(norm)) {
      uniqueCompanyNames.set(norm, rawCompany)
    }
  }

  const normToCompanyId = new Map<string, string>()
  await Promise.all(
    Array.from(uniqueCompanyNames.entries()).map(async ([norm, displayName]) => {
      try {
        const upserted = await upsertCompany({ userId, name: displayName })
        normToCompanyId.set(norm, upserted.id)
      } catch {
        // Fail-soft if company normalization/upsert fails
      }
    })
  )

  const companyLeadIncrements = new Map<string, number>()

  const data = validRows.map((r) => {
    const rawCompany = r.company ? String(r.company).trim() : ''
    const norm = rawCompany ? normalizeCompanyName(rawCompany) : ''
    const companyId = norm ? (normToCompanyId.get(norm) ?? null) : null
    if (companyId) {
      companyLeadIncrements.set(companyId, (companyLeadIncrements.get(companyId) ?? 0) + 1)
    }

    return {
      leadListId: id,
      firstName: (r.firstName ?? r.first_name ?? '').trim(),
      lastName: (r.lastName ?? r.last_name)?.trim() || null,
      email: r.email?.trim() || null,
      phone: r.phone?.trim() || null,
      company: rawCompany || null,
      companyId,
      linkedinUrl: (r.linkedinUrl ?? r.linkedin_url)?.trim() || null,
      headline: r.headline?.trim() || null,
    }
  })

  // Single createMany — one DB round-trip for the entire batch
  const result = await prisma.lead.createMany({ data })

  if (companyLeadIncrements.size > 0) {
    const now = new Date()
    await Promise.allSettled(
      Array.from(companyLeadIncrements.entries()).map(([companyId, count]) =>
        prisma.company.update({
          where: { id: companyId },
          data: {
            leadCount: { increment: count },
            lastActivityAt: now,
          },
        })
      )
    )
  }

  return NextResponse.json({
    imported: result.count,
    companiesTouched: companyLeadIncrements.size,
  }, { status: 201 })
}
