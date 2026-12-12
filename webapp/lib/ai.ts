// Unified AI provider abstraction — supports Anthropic, OpenAI, and Gemini.
// Users store their own API keys in Settings (encrypted in DB).
// Falls back to server env vars (ANTHROPIC_API_KEY etc.) if no user key set.
//
// Provider choice (when the caller doesn't force one):
//   1. a key the *user* saved — AI_PROVIDER first, then anthropic → openai → gemini
//   2. otherwise a server env key, in the same order
// So a user who only saved a Gemini key gets Gemini everywhere, with no
// server env change needed.

import { prisma } from '@/lib/prisma'
import { safeDecrypt } from '@/lib/encryption'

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

// `gemini-flash-latest` is Google's rolling alias for the current Flash model,
// so it keeps working as Gemini versions are retired. Override with GEMINI_MODEL.
const GEMINI_DEFAULT_MODEL = 'gemini-flash-latest'
// Tried once if the configured Gemini model is not found (404).
const GEMINI_FALLBACK_MODEL = 'gemini-2.5-flash'

export const AI_MODELS: AIModel[] = [
  { provider: 'anthropic', model: 'claude-haiku-4-5-20251001',  label: 'Claude Haiku (Anthropic)' },
  { provider: 'anthropic', model: 'claude-sonnet-4-6',          label: 'Claude Sonnet (Anthropic)' },
  { provider: 'openai',    model: 'gpt-4o-mini',                label: 'GPT-4o Mini (OpenAI)' },
  { provider: 'openai',    model: 'gpt-4o',                     label: 'GPT-4o (OpenAI)' },
  { provider: 'gemini',    model: GEMINI_DEFAULT_MODEL,         label: 'Gemini Flash (Google)' },
  { provider: 'gemini',    model: GEMINI_FALLBACK_MODEL,        label: 'Gemini 2.5 Flash (Google)' },
]

function getEnvProvider(): AIProvider {
  const p = (process.env.AI_PROVIDER ?? 'anthropic').toLowerCase()
  return isAIProvider(p) ? p : 'anthropic'
}

function defaultModelFor(provider: AIProvider): string {
  // AI_MODEL only applies to the server's own preferred provider — it would be
  // an invalid model name for any other provider.
  if (process.env.AI_MODEL && provider === getEnvProvider()) return process.env.AI_MODEL
  if (provider === 'openai') return 'gpt-4o-mini'
  if (provider === 'gemini') return process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL
  return 'claude-haiku-4-5-20251001'
}

function getEnvApiKey(provider: AIProvider): string | undefined {
  const key = provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY
    : provider === 'openai' ? process.env.OPENAI_API_KEY
    : process.env.GEMINI_API_KEY
  return key && key !== 'placeholder' ? key : undefined
}

/** Providers with a server-level env key (shared by every user). */
export function getConfiguredProviders(): AIProvider[] {
  return AI_PROVIDERS.filter(p => !!getEnvApiKey(p))
}

/** Decrypted per-user keys, only for providers the user saved. */
async function getUserKeys(userId: string): Promise<Partial<Record<AIProvider, string>>> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiKeyAnthropic: true, aiKeyOpenai: true, aiKeyGemini: true },
  })
  if (!user) return {}
  const out: Partial<Record<AIProvider, string>> = {}
  const anthropic = safeDecrypt(user.aiKeyAnthropic)
  const openai = safeDecrypt(user.aiKeyOpenai)
  const gemini = safeDecrypt(user.aiKeyGemini)
  if (anthropic) out.anthropic = anthropic
  if (openai) out.openai = openai
  if (gemini) out.gemini = gemini
  return out
}

/** Every provider usable for this user: their own keys first, then server keys. */
export async function getAvailableProviders(userId?: string): Promise<AIProvider[]> {
  const userKeys = userId ? await getUserKeys(userId) : {}
  return AI_PROVIDERS.filter(p => !!userKeys[p] || !!getEnvApiKey(p))
}

// Per-user DB key takes priority over server env var
export async function resolveApiKey(provider: AIProvider, userId?: string): Promise<string | null> {
  if (userId) {
    const userKeys = await getUserKeys(userId)
    if (userKeys[provider]) return userKeys[provider]!
  }
  return getEnvApiKey(provider) ?? null
}

/**
 * Picks the provider + key to use. An explicitly requested provider is
 * honoured (and errors if it has no key); otherwise see the order at the top.
 */
export async function resolveProvider(opts?: { provider?: AIProvider; userId?: string }): Promise<{ provider: AIProvider; apiKey: string }> {
  const userKeys = opts?.userId ? await getUserKeys(opts.userId) : {}
  const keyFor = (p: AIProvider) => userKeys[p] ?? getEnvApiKey(p)

  if (opts?.provider) {
    const apiKey = keyFor(opts.provider)
    if (!apiKey) throw new Error(`${opts.provider} API key not configured. Add it in Settings → AI Providers.`)
    return { provider: opts.provider, apiKey }
  }

  // The user's own keys always win over shared server keys (BYOK); within each
  // group the server's preferred AI_PROVIDER goes first.
  const preferred = getEnvProvider()
  const ordered: AIProvider[] = [preferred, ...AI_PROVIDERS.filter(p => p !== preferred)]
  for (const p of ordered) {
    if (userKeys[p]) return { provider: p, apiKey: userKeys[p]! }
  }
  for (const p of ordered) {
    const envKey = getEnvApiKey(p)
    if (envKey) return { provider: p, apiKey: envKey }
  }
  throw new Error('No AI provider configured. Add an Anthropic, OpenAI or Gemini API key in Settings → AI Providers.')
}

function isModelNotFound(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /\b404\b|not found|is not supported/i.test(msg)
}

export async function generateText(prompt: string, opts?: {
  provider?: AIProvider
  model?: string
  maxTokens?: number
  temperature?: number
  systemPrompt?: string
  userId?: string
}): Promise<string> {
  const { provider, apiKey } = await resolveProvider({ provider: opts?.provider, userId: opts?.userId })
  // A caller-supplied model only makes sense with the provider it asked for.
  const model       = (opts?.provider && opts?.model) ? opts.model : defaultModelFor(provider)
  const maxTokens   = opts?.maxTokens ?? 300
  const temperature = opts?.temperature

  if (provider === 'anthropic') {
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    const client = new Anthropic({ apiKey })
    const res = await client.messages.create({
      model,
      max_tokens: maxTokens,
      ...(typeof temperature === 'number' ? { temperature } : {}),
      ...(opts?.systemPrompt ? { system: opts.systemPrompt } : {}),
      messages: [{ role: 'user', content: prompt }],
    })
    return res.content[0].type === 'text' ? res.content[0].text.trim() : ''
  }

  if (provider === 'openai') {
    const { default: OpenAI } = await import('openai')
    const client = new OpenAI({ apiKey })
    const messages: Array<{ role: 'system' | 'user'; content: string }> = []
    if (opts?.systemPrompt) messages.push({ role: 'system', content: opts.systemPrompt })
    messages.push({ role: 'user', content: prompt })
    const res = await client.chat.completions.create({
      model,
      max_tokens: maxTokens,
      ...(typeof temperature === 'number' ? { temperature } : {}),
      messages,
    })
    return res.choices[0]?.message?.content?.trim() ?? ''
  }

  // Gemini
  const { GoogleGenerativeAI } = await import('@google/generative-ai')
  const genAI = new GoogleGenerativeAI(apiKey)
  const run = async (modelName: string) => {
    // No maxOutputTokens: on Gemini "thinking" models it also caps the hidden
    // reasoning tokens, so small budgets (e.g. a 10-token classifier) come
    // back empty. Prompts here already ask for short output.
    const geminiModel = genAI.getGenerativeModel({
      model: modelName,
      ...(opts?.systemPrompt ? { systemInstruction: opts.systemPrompt } : {}),
      ...(typeof temperature === 'number' ? { generationConfig: { temperature } } : {}),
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
