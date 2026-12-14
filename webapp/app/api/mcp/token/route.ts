import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { mintMcpUserToken } from '@/lib/mcp/tokenAuth'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const token = mintMcpUserToken(session.user.id)
  return NextResponse.json({ token, tokenType: 'user_scoped' })
}
