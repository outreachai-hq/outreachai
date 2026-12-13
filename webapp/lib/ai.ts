// Unified AI provider abstraction — supports Anthropic, OpenAI, and Gemini.
// Users store their own API keys in Settings (encrypted in DB).
// Falls back to server env vars (ANTHROPIC_API_KEY etc.) if no user key set,
// and automatically falls back across available providers if a key is invalid/expired.

import { prisma } from '@/lib/prisma'
import { safeDecrypt } from '@/lib/encryption'
import { cleanEnvSecret } from '@/lib/cleanEnvSecret'

export type AIProvider = 'anthropic' | 'openai' | 'gemini'

export const AI_PROVIDERS: AIProvider[] = ['anthropic', 'openai', 'gemini']

export function isAIProvider(value: unknown): value is AIProvider {
  return typeof value === 'string' && (AI_PROVIDERS as string[]).includes(value)
}

export interface AIModel {
  provider: AIProvider
  model: string
  label: string
}

const GEMINI_DEFAULT_MODEL = 'gemini-flash-latest'
const GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash'

export const AI_MODELS: AIModel[] = [
  { provider: 'anthropic', model: 'claude-haiku-4-5-20251001', label: 'Claude Haiku (Anthropic)' },
  { provider: 'anthropic', model: 'claude-sonnet-4-6', label: 'Claude Sonnet (Anthropic)' },
  { provider: 'openai', model: 'gpt-4o-mini', label: 'GPT-4o Mini (OpenAI)' },
  { provider: 'openai', model: 'gpt-4o', label: 'GPT-4o (OpenAI)' },
  { provider: 'gemini', model: GEMINI_DEFAULT_MODEL, label: 'Gemini Flash (Google)' },
  { provider: 'gemini', model: GEMINI_FALLBACK_MODEL, label: 'Gemini 2.5 Flash (Google)' },
]

function getEnvProvider(): AIProvider {
  const p = (process.env.AI_PROVIDER ?? 'anthropic').trim().toLowerCase()
  return isAIProvider(p) ? p : 'anthropic'
}

function defaultModelFor(provider: AIProvider): string {
  if (process.env.AI_MODEL && provider === getEnvProvider()) return process.env.AI_MODEL.trim()
  if (provider === 'openai') return 'gpt-4o-mini'
  if (provider === 'gemini') return process.env.GEMINI_MODEL?.trim() || GEMINI_DEFAULT_MODEL
  return 'claude-haiku-4-5-20251001'
}

function getEnvApiKey(provider: AIProvider): string | undefined {
  const raw =
    provider === 'anthropic'
      ? process.env.ANTHROPIC_API_KEY
      : provider === 'openai'
        ? process.env.OPENAI_API_KEY
        : process.env.GEMINI_API_KEY
  const key = cleanEnvSecret(raw)
  return key && key !== 'placeholder' ? key : undefined
}

/** Providers with a server-level env key (shared by every user). */
export function getConfiguredProviders(): AIProvider[] {
  return AI_PROVIDERS.filter((p) => !!getEnvApiKey(p))
}

/** Decrypted per-user keys, only for providers the user saved. */
async function getUserKeys(userId: string): Promise<Partial<Record<AIProvider, string>>> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiKeyAnthropic: true, aiKeyOpenai: true, aiKeyGemini: true },
  })
  if (!user) return {}
  const out: Partial<Record<AIProvider, string>> = {}
  const anthropic = cleanEnvSecret(safeDecrypt(user.aiKeyAnthropic) ?? undefined)
  const openai = cleanEnvSecret(safeDecrypt(user.aiKeyOpenai) ?? undefined)
  const gemini = cleanEnvSecret(safeDecrypt(user.aiKeyGemini) ?? undefined)
  if (anthropic) out.anthropic = anthropic
  if (openai) out.openai = openai
  if (gemini) out.gemini = gemini
  return out
}

/** Every provider usable for this user: their own keys first, then server keys. */
export async function getAvailableProviders(userId?: string): Promise<AIProvider[]> {
  const userKeys = userId ? await getUserKeys(userId) : {}
  return AI_PROVIDERS.filter((p) => !!userKeys[p] || !!getEnvApiKey(p))
}

export async function resolveApiKey(provider: AIProvider, userId?: string): Promise<string | null> {
  if (userId) {
    const userKeys = await getUserKeys(userId)
    if (userKeys[provider]) return userKeys[provider]!
  }
  return getEnvApiKey(provider) ?? null
}

async function resolveProviderCandidates(opts?: {
  provider?: AIProvider
  userId?: string
}): Promise<Array<{ provider: AIProvider; apiKey: string }>> {
  const userKeys = opts?.userId ? await getUserKeys(opts.userId) : {}
  const keyFor = (p: AIProvider) => userKeys[p] ?? getEnvApiKey(p)

  if (opts?.provider) {
    const apiKey = keyFor(opts.provider)
    if (!apiKey) {
      throw new Error(`${opts.provider} API key not configured. Add it in Settings → AI Providers.`)
    }
    return [{ provider: opts.provider, apiKey }]
  }

  const preferred = getEnvProvider()
  const ordered: AIProvider[] = [preferred, ...AI_PROVIDERS.filter((p) => p !== preferred)]
  const candidates: Array<{ provider: AIProvider; apiKey: string }> = []
  const seen = new Set<string>()

  for (const p of ordered) {
    const k = userKeys[p]
    if (k && !seen.has(`${p}:${k}`)) {
      seen.add(`${p}:${k}`)
      candidates.push({ provider: p, apiKey: k })
    }
  }
  for (const p of ordered) {
    const envKey = getEnvApiKey(p)
    if (envKey && !seen.has(`${p}:${envKey}`)) {
      seen.add(`${p}:${envKey}`)
      candidates.push({ provider: p, apiKey: envKey })
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      'No AI provider configured. Add an Anthropic, OpenAI or Gemini API key in Settings → AI Providers.',
    )
  }
  return candidates
}

/**
 * Picks the primary provider + key to use. An explicitly requested provider is
 * honoured (and errors if it has no key).
 */
export async function resolveProvider(opts?: {
  provider?: AIProvider
  userId?: string
}): Promise<{ provider: AIProvider; apiKey: string }> {
  const candidates = await resolveProviderCandidates(opts)
  return candidates[0]
}

function isModelNotFound(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /\b404\b|not found|is not supported/i.test(msg)
}

async function callSingleProvider(
  provider: AIProvider,
  apiKey: string,
  prompt: string,
  opts?: {
    provider?: AIProvider
    model?: string
    maxTokens?: number
    systemPrompt?: string
  },
): Promise<string> {
  const model = opts?.provider && opts?.model ? opts.model : defaultModelFor(provider)
  const maxTokens = opts?.maxTokens ?? 300

  if (provider === 'anthropic') {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    const client = new Anthropic({ apiKey })
    const res = await client.messages.create({
      model,
      max_tokens: maxTokens,
      ...(opts?.systemPrompt ? { system: opts.systemPrompt } : {}),
      messages: [{ role: 'user', content: prompt }],
    })
    return res.content[0]?.type === 'text' ? res.content[0].text.trim() : ''
  }

  if (provider === 'openai') {
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({ apiKey })
    const messages: Array<{ role: 'system' | 'user'; content: string }> = []
    if (opts?.systemPrompt) messages.push({ role: 'system', content: opts.systemPrompt })
    messages.push({ role: 'user', content: prompt })
    const res = await client.chat.completions.create({ model, max_tokens: maxTokens, messages })
    return res.choices[0]?.message?.content?.trim() ?? ''
  }

  const { GoogleGenerativeAI } = await import('@google/generative-ai')
  const genAI = new GoogleGenerativeAI(apiKey)
  const run = async (modelName: string) => {
    const geminiModel = genAI.getGenerativeModel({
      model: modelName,
      ...(opts?.systemPrompt ? { systemInstruction: opts.systemPrompt } : {}),
    })
    const res = await geminiModel.generateContent(prompt)
    return res.response.text().trim()
  }
  try {
    return await run(model)
  } catch (err) {
    if (model !== GEMINI_FALLBACK_MODEL && isModelNotFound(err)) return run(GEMINI_FALLBACK_MODEL)
    throw err
  }
}

export async function generateText(
  prompt: string,
  opts?: {
    provider?: AIProvider
    model?: string
    maxTokens?: number
    systemPrompt?: string
    userId?: string
  },
): Promise<string> {
  const candidates = await resolveProviderCandidates({
    provider: opts?.provider,
    userId: opts?.userId,
  })

  let lastErr: unknown = null
  for (const candidate of candidates) {
    try {
      return await callSingleProvider(candidate.provider, candidate.apiKey, prompt, opts)
    } catch (err) {
      lastErr = err
      if (candidates.length > 1) {
        console.warn(`[ai] ${candidate.provider} failed, trying fallback provider:`, err instanceof Error ? err.message : err)
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('All configured AI providers failed.')
}
