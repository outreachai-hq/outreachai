import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params

  const lead = await prisma.lead.findUnique({
    where: { id },
    include: { leadList: true },
  })

  if (!lead || lead.leadList.userId !== session.user.id) {
    return NextResponse.json({ error: 'Lead not found' }, { status: 404 })
  }

  await prisma.lead.delete({ where: { id } })
  return NextResponse.json({ success: true })
}
