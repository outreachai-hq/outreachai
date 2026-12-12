import { prisma } from './prisma'
import { generateText, getAvailableProviders } from './ai'

type ReplyLabel = 'interested' | 'not_interested' | 'out_of_office' | 'other'
const LABELS: ReplyLabel[] = ['interested', 'not_interested', 'out_of_office', 'other']

/** Maps a model's free-text answer to one of our labels ('other' if unclear). */
export function parseReplyLabel(raw: string): ReplyLabel {
  const text = raw.trim().toLowerCase().replace(/[^a-z_ ]/g, '').replace(/\s+/g, '_')
  return (LABELS as string[]).includes(text) ? (text as ReplyLabel) : 'other'
}

// Uses whichever AI key the user saved (Anthropic, OpenAI or Gemini) via the
// shared generateText(), which also decrypts the stored key.
export async function classifyReplyIfNeeded(userId: string, conversationId: string): Promise<void> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: {
      messages: { orderBy: { sentAt: 'desc' }, take: 5 },
    },
  })
  if (!conversation) return

  if ((await getAvailableProviders(userId)).length === 0) return

  const messageSummary = conversation.messages
    .slice()
    .reverse()
    .map((m) => `${m.direction === 'in' ? 'Prospect' : 'You'}: ${m.body.slice(0, 300)}`)
    .join('\n')

  const prompt = `Classify this sales conversation reply as one of: interested, not_interested, out_of_office, other. Reply with just the label, nothing else.\n\nConversation:\n${messageSummary}`

  let label: ReplyLabel
  try {
    label = parseReplyLabel(await generateText(prompt, { userId, maxTokens: 10 }))
  } catch {
    return
  }

  if (label !== 'other') {
    const current = conversation.labels ?? []
    if (!current.includes(label)) {
      await prisma.conversation.update({
        where: { id: conversationId },
        data: { labels: [...current.filter((l) => !['interested', 'not_interested', 'out_of_office'].includes(l)), label] },
      })
    }
  }
}
