import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { AI_MODELS, getAvailableProviders, resolveProvider } from '@/lib/ai'

export async function GET() {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Includes the user's own saved keys (Anthropic / OpenAI / Gemini), not only server env keys.
  const configured = await getAvailableProviders(session.user.id)
  const models = AI_MODELS.filter(m => configured.includes(m.provider))
  const active = configured.length
    ? (await resolveProvider({ userId: session.user.id })).provider
    : null

  return NextResponse.json({
    configured,
    models,
    activeProvider: active,
    activeModel:    process.env.AI_MODEL ?? null,
  })
}
