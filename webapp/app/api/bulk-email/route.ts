import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/getUserId'
import { BulkEmailError, createBulkEmailJob, listBulkEmailJobs } from '@/lib/bulkEmail'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json({ jobs: await listBulkEmailJobs(userId) })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({}))
  try {
    const job = await createBulkEmailJob({
      userId,
      emailAccountId: String(body.emailAccountId ?? ''),
      name: typeof body.name === 'string' ? body.name : undefined,
      subject: body.subject,
      body: body.body,
      recipients: body.recipients,
    })
    return NextResponse.json({ job }, { status: 201 })
  } catch (err) {
    if (err instanceof BulkEmailError) return NextResponse.json({ error: err.message }, { status: err.status })
    throw err
  }
}
