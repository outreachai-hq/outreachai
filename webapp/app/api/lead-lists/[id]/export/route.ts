import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { maskLockedAgentLeads } from '@/lib/booked/maskLockedLeads'
import { buildLeadsCsv, leadCsvFileName } from '@/lib/leadCsv'

export const dynamic = 'force-dynamic'

/** GET /api/lead-lists/:id/export — downloads every lead in the list as CSV. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params

  const list = await prisma.leadList.findFirst({
    where: { id, userId: session.user.id },
    select: {
      name: true,
      leads: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          company: true,
          linkedinUrl: true,
          phone: true,
          headline: true,
          status: true,
          score: true,
          tags: true,
          customFields: true,
          createdAt: true,
        },
      },
    },
  })

  if (!list) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const safeLeads = await maskLockedAgentLeads(list.leads)
  const csv = buildLeadsCsv(safeLeads)
  const fileName = leadCsvFileName(list.name)

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'no-store',
    },
  })
}
