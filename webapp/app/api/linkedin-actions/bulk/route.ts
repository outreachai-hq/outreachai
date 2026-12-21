import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { queueLinkedInActions } from '@/lib/linkedinQueue'

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const userId = session.user.id
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const leadIds = Array.isArray(body.leadIds)
    ? body.leadIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : []
  const actionType: 'chat_message' | 'connection_request' =
    body.actionType === 'connection_request' ? 'connection_request' : 'chat_message'
  const messageTemplate = typeof body.messageTemplate === 'string' ? body.messageTemplate.trim() : ''

  if (leadIds.length === 0) {
    return NextResponse.json({ error: 'Select at least one lead to message.' }, { status: 400 })
  }
  if (!messageTemplate) {
    return NextResponse.json({ error: 'Message template cannot be empty.' }, { status: 400 })
  }

  const result = await queueLinkedInActions({
    userId,
    leadIds,
    actionType,
    messageTemplate,
    origin: (req.nextUrl ?? new URL(req.url)).origin,
    autoReplyAndBook: body.autoReplyAndBook !== false,
  })

  return NextResponse.json(
    {
      queuedCount: result.queuedItems.length,
      skippedNoLinkedInUrl: result.skippedNoLinkedInUrl,
      skippedAlreadyMessaged: result.skippedAlreadyMessaged,
      meetingUrl: result.meetingUrl,
      queuedItems: result.queuedItems,
    },
    { status: 201 },
  )
}
