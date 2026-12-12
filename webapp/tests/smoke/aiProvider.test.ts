import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { prisma } from '@/lib/prisma'

// Keys are stored "encrypted"; identity decrypt keeps the test readable.
vi.mock('@/lib/encryption', () => ({ safeDecrypt: (v: string | null) => v || null }))

const calls: Array<{ provider: string; model: string; apiKey: string }> = []
let geminiFailModel: string | null = null
let anthropicFail401 = false

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    apiKey: string
    constructor(o: { apiKey: string }) { this.apiKey = o.apiKey }
    messages = {
      create: async (req: { model: string }) => {
        if (anthropicFail401) throw new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')
        calls.push({ provider: 'anthropic', model: req.model, apiKey: this.apiKey })
        return { content: [{ type: 'text', text: ' claude says hi ' }] }
      },
    }
  },
}))

vi.mock('openai', () => ({
  default: class {
    apiKey: string
    constructor(o: { apiKey: string }) { this.apiKey = o.apiKey }
    chat = {
      completions: {
        create: async (req: { model: string }) => {
          calls.push({ provider: 'openai', model: req.model, apiKey: this.apiKey })
          return { choices: [{ message: { content: 'gpt says hi' } }] }
        },
      },
    }
  },
}))

vi.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: class {
    apiKey: string
    constructor(apiKey: string) { this.apiKey = apiKey }
    getGenerativeModel(cfg: { model: string }) {
      return {
        generateContent: async () => {
          if (cfg.model === geminiFailModel) throw new Error(`[404 Not Found] models/${cfg.model} is not found`)
          calls.push({ provider: 'gemini', model: cfg.model, apiKey: this.apiKey })
          return { response: { text: () => ' gemini says hi ' } }
        },
      }
    }
  },
}))

import { generateText, getAvailableProviders, resolveProvider } from '@/lib/ai'
import { parseReplyLabel } from '@/lib/classifyReply'

const ENV_KEYS = ['AI_PROVIDER', 'AI_MODEL', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'] as const
const saved: Record<string, string | undefined> = {}

function userKeys(keys: { aiKeyAnthropic?: string; aiKeyOpenai?: string; aiKeyGemini?: string }) {
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    aiKeyAnthropic: null, aiKeyOpenai: null, aiKeyGemini: null, ...keys,
  } as never)
}

beforeEach(() => {
  calls.length = 0
  geminiFailModel = null
  anthropicFail401 = false
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k] }
})
afterEach(() => {
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
  vi.mocked(prisma.user.findUnique).mockReset()
})

describe('AI provider selection', () => {
  it('uses Gemini when the user saved only a Gemini key (even with AI_PROVIDER=anthropic)', async () => {
    process.env.AI_PROVIDER = 'anthropic'
    userKeys({ aiKeyGemini: 'user-gemini' })
    const out = await generateText('hi', { userId: 'u1' })
    expect(out).toBe('gemini says hi')
    expect(calls).toEqual([{ provider: 'gemini', model: 'gemini-flash-latest', apiKey: 'user-gemini' }])
  })

  it("prefers the user's own key over a shared server key", async () => {
    process.env.AI_PROVIDER = 'anthropic'
    process.env.ANTHROPIC_API_KEY = 'server-anthropic'
    userKeys({ aiKeyGemini: 'user-gemini' })
    expect(await resolveProvider({ userId: 'u1' })).toEqual({ provider: 'gemini', apiKey: 'user-gemini' })
  })

  it('follows AI_PROVIDER among the user\'s keys', async () => {
    process.env.AI_PROVIDER = 'gemini'
    userKeys({ aiKeyAnthropic: 'user-claude', aiKeyGemini: 'user-gemini' })
    expect((await resolveProvider({ userId: 'u1' })).provider).toBe('gemini')
  })

  it('falls back to server env keys when the user has none', async () => {
    process.env.OPENAI_API_KEY = 'server-openai'
    userKeys({})
    await generateText('hi', { userId: 'u1' })
    expect(calls[0]).toMatchObject({ provider: 'openai', apiKey: 'server-openai', model: 'gpt-4o-mini' })
  })

  it('does not apply AI_MODEL to a provider it was not meant for', async () => {
    process.env.AI_PROVIDER = 'anthropic'
    process.env.AI_MODEL = 'claude-sonnet-4-6'
    userKeys({ aiKeyGemini: 'user-gemini' })
    await generateText('hi', { userId: 'u1' })
    expect(calls[0].model).toBe('gemini-flash-latest')
  })

  it('retries Gemini on a fallback model when the configured one is not found', async () => {
    process.env.GEMINI_MODEL = 'gemini-retired'
    geminiFailModel = 'gemini-retired'
    userKeys({ aiKeyGemini: 'user-gemini' })
    expect(await generateText('hi', { userId: 'u1' })).toBe('gemini says hi')
    expect(calls[0].model).toBe('gemini-2.5-flash')
  })

  it('errors clearly for an explicitly requested provider without a key', async () => {
    userKeys({ aiKeyGemini: 'user-gemini' })
    await expect(generateText('hi', { userId: 'u1', provider: 'openai' })).rejects.toThrow(/openai API key not configured/)
  })

  it('errors when no provider is configured at all', async () => {
    userKeys({})
    await expect(generateText('hi', { userId: 'u1' })).rejects.toThrow(/No AI provider configured/)
    expect(await getAvailableProviders('u1')).toEqual([])
  })

  it('lists user and server providers together', async () => {
    process.env.ANTHROPIC_API_KEY = 'server-anthropic'
    userKeys({ aiKeyGemini: 'user-gemini' })
    expect(await getAvailableProviders('u1')).toEqual(['anthropic', 'gemini'])
  })

  it('automatically falls back to Gemini when Anthropic fails with 401 invalid x-api-key', async () => {
    anthropicFail401 = true
    process.env.ANTHROPIC_API_KEY = 'expired-claude-key'
    process.env.GEMINI_API_KEY = 'valid-gemini-key'
    userKeys({})
    const out = await generateText('Write intro', { userId: 'u1' })
    expect(out).toBe('gemini says hi')
    expect(calls[0]).toMatchObject({ provider: 'gemini', apiKey: 'valid-gemini-key' })
  })
})

describe('parseReplyLabel', () => {
  it('normalises model output to a known label', () => {
    expect(parseReplyLabel('Interested')).toBe('interested')
    expect(parseReplyLabel(' not_interested.\n')).toBe('not_interested')
    expect(parseReplyLabel('Not interested')).toBe('not_interested')
    expect(parseReplyLabel('out of office')).toBe('out_of_office')
    expect(parseReplyLabel('maybe later?')).toBe('other')
  })
})
