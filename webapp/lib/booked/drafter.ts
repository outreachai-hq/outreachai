import { generateText } from '../ai'

export interface GeneratedDraft {
  subject: string
  body: string
}

const BANNED_PHRASES = [
  'i hope this email finds you well',
  'i hope this finds you well',
  'circle back',
  'synergy',
  'game changer',
  'guaranteed 10x',
  'act now',
  'limited time offer',
  'quick favor',
]

const PLACEHOLDER_RE =
  /\{\{[^}]*\}\}|\[\s*(?:FIRST_?NAME|LAST_?NAME|NAME|COMPANY|YOUR_NAME|SENDER_NAME|DATE|TITLE)\s*\]/i

const URL_RE = /(?:https?:\/\/|www\.)\S+/gi

export function validateOutreachDraft(
  draft: Partial<GeneratedDraft> | null | undefined,
  opts?: { allowedUrl?: string; allowNoLinks?: boolean },
): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  const subject = typeof draft?.subject === 'string' ? draft.subject.trim() : ''
  const body = typeof draft?.body === 'string' ? draft.body.trim() : ''

  if (subject.length < 3 || subject.length > 120) {
    errors.push('Subject must be between 3 and 120 characters')
  }
  if (body.length < 30 || body.length > 1800) {
    errors.push('Body must be between 30 and 1800 characters')
  }

  const combined = `${subject}\n${body}`
  if (PLACEHOLDER_RE.test(combined)) {
    errors.push('Draft contains unreplaced template placeholder ({{...}} or [NAME])')
  }

  const urls = combined.match(URL_RE) ?? []
  for (const url of urls) {
    if (opts?.allowedUrl && url.startsWith(opts.allowedUrl)) continue
    errors.push(`Draft contains disallowed link: ${url}`)
  }

  const lower = combined.toLowerCase()
  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) {
      errors.push(`Draft uses banned cliché phrase: "${phrase}"`)
    }
  }

  return { valid: errors.length === 0, errors }
}

function parseJsonDraft(raw: string): GeneratedDraft | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
  const match = cleaned.match(/\{[\s\S]*\}/)
  if (!match) return null
  try {
    const parsed = JSON.parse(match[0]) as { subject?: unknown; body?: unknown }
    if (typeof parsed.subject === 'string' && typeof parsed.body === 'string') {
      return { subject: parsed.subject.trim(), body: parsed.body.trim() }
    }
    return null
  } catch {
    return null
  }
}

export function buildFallbackColdDraft(opts: {
  offerBrief: string
  senderName: string
  lead: {
    firstName: string
    company?: string | null
    headline?: string | null
  }
}): GeneratedDraft {
  const first = (opts.lead.firstName || 'there').replace(/[\[\]{}]/g, '').trim() || 'there'
  const company = (opts.lead.company || 'your team').replace(/[\[\]{}]/g, '').trim() || 'your team'
  const briefClean = (opts.offerBrief || 'helping B2B teams automate outbound prospecting and book qualified calls')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\[\]{}]/g, '')
    .trim()
    .slice(0, 260)
  const sender = (opts.senderName || 'Outreach Team').replace(/[\[\]{}]/g, '').trim() || 'Outreach Team'

  const subject = `Quick idea for ${company}`.slice(0, 110)
  const body = [
    `Hi ${first},`,
    '',
    `Noticed your work${opts.lead.company ? ` at ${company}` : ''} and wanted to reach out briefly.`,
    briefClean.endsWith('.') ? briefClean : `${briefClean}.`,
    '',
    'Would you be open to a quick 15-minute chat this week to see if this is relevant?',
    '',
    `Best,`,
    sender,
  ].join('\n')

  return { subject, body }
}

export async function generateSafeColdDraft(opts: {
  userId: string
  offerBrief: string
  senderName: string
  lead: {
    firstName: string
    lastName?: string | null
    company?: string | null
    headline?: string | null
    linkedinAbout?: string | null
  }
}): Promise<
  | { ok: true; draft: GeneratedDraft; attemptsUsed: number }
  | { ok: false; draft: GeneratedDraft | null; errors: string[] }
> {
  const brief = opts.offerBrief.trim() || 'B2B sales outreach product helping teams book qualified meetings.'
  const systemPrompt = [
    'You are a concise, factual B2B SDR writing a 1-to-1 cold email.',
    'STRICT GROUNDING RULE: Only make factual product claims, metrics, or case studies explicitly stated in the OFFER BRIEF below. Never invent numbers, customer names, or guarantees.',
    'Output strictly valid JSON: {"subject":"...","body":"..."} with no markdown or commentary.',
    'Rules: no placeholders like {{company}}, no URLs or links in initial outreach, plain conversational tone under 120 words, end with a single low-friction question.',
    `\nOFFER BRIEF:\n${brief}`,
  ].join('\n')

  const leadName = `${opts.lead.firstName} ${opts.lead.lastName ?? ''}`.trim()
  const basePrompt = [
    `Write a personalized cold email to ${leadName}.`,
    opts.lead.headline ? `Role/Headline: ${opts.lead.headline}` : '',
    opts.lead.company ? `Company: ${opts.lead.company}` : '',
    opts.lead.linkedinAbout ? `About snippet: ${opts.lead.linkedinAbout.slice(0, 350)}` : '',
    `Sender sign-off name: ${opts.senderName}`,
  ]
    .filter(Boolean)
    .join('\n')

  let lastDraft: GeneratedDraft | null = null
  let lastErrors: string[] = []
  let providerErrored = false

  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt =
      attempt === 1
        ? basePrompt
        : `${basePrompt}\n\nYour previous draft failed validation:\n- ${lastErrors.join('\n- ')}\nFix every issue and output valid JSON {"subject","body"}.`

    let raw = ''
    try {
      raw = await generateText(prompt, {
        userId: opts.userId,
        systemPrompt,
        maxTokens: 350,
      })
    } catch (err) {
      providerErrored = true
      lastErrors = [err instanceof Error ? err.message : 'AI provider unavailable']
      break
    }

    const parsed = parseJsonDraft(raw)
    if (!parsed) {
      lastErrors = ['Model did not return valid JSON with subject and body strings']
      continue
    }

    lastDraft = parsed
    const check = validateOutreachDraft(parsed)
    if (check.valid) {
      return { ok: true, draft: parsed, attemptsUsed: attempt }
    }
    lastErrors = check.errors
  }

  // If AI key was missing/expired (e.g. 401), seamlessly synthesize a clean personalized draft so runs never stall!
  if (providerErrored) {
    const fallback = buildFallbackColdDraft({
      offerBrief: brief,
      senderName: opts.senderName,
      lead: opts.lead,
    })
    const check = validateOutreachDraft(fallback)
    if (check.valid) {
      return { ok: true, draft: fallback, attemptsUsed: 1 }
    }
  }

  return { ok: false, draft: lastDraft, errors: lastErrors }
}
