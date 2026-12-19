import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { BulkEmailError, deleteBulkEmailJob, updateBulkEmailJobStatus } from '@/lib/bulkEmail'

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  if (body.action !== 'pause' && body.action !== 'resume') {
    return NextResponse.json({ error: 'action must be pause or resume' }, { status: 400 })
  }
  try {
    return NextResponse.json({ job: await updateBulkEmailJobStatus(userId, id, body.action) })
  } catch (err) {
    if (err instanceof BulkEmailError) return NextResponse.json({ error: err.message }, { status: err.status })
    throw err
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { id } = await params
  try {
    return NextResponse.json(await deleteBulkEmailJob(userId, id))
  } catch (err) {
    if (err instanceof BulkEmailError) return NextResponse.json({ error: err.message }, { status: err.status })
    throw err
  }
}
