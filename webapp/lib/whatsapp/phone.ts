/**
 * WhatsApp addressing helpers.
 *
 * A WhatsApp chat is addressed by a JID, and only `<digits>@s.whatsapp.net` JIDs are phone
 * numbers. Newer WhatsApp builds hide the number behind a private `<id>@lid` JID, groups use
 * `@g.us`, channels `@newsletter` and status updates `status@broadcast`. Stripping the domain
 * off those IDs and treating the digits as a phone number sends the message to a number that
 * does not exist, so every outbound path resolves its recipient through this module.
 */

// Country calling codes, used to read the country of the user's connected WhatsApp number.
const CALLING_CODES = new Set([
  '1', '7', '20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45',
  '46', '47', '48', '49', '51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63',
  '64', '65', '66', '81', '82', '84', '86', '90', '91', '92', '93', '94', '95', '98', '211',
  '212', '213', '216', '218', '220', '221', '233', '234', '237', '251', '254', '255', '256',
  '260', '263', '351', '352', '353', '354', '358', '380', '852', '880', '886', '960', '961',
  '962', '963', '964', '965', '966', '967', '968', '971', '972', '973', '974', '975', '977',
])

export function defaultWaCountryCode(): string {
  return (process.env.WA_DEFAULT_COUNTRY_CODE || '91').replace(/\D/g, '') || '91'
}

/** Calling code of a full international number, e.g. "917262887683" → "91". */
export function callingCodeOf(phoneDigits: string | null | undefined): string | null {
  const digits = (phoneDigits || '').replace(/\D/g, '')
  if (digits.length < 8) return null
  for (const len of [3, 2, 1]) {
    const prefix = digits.slice(0, len)
    if (CALLING_CODES.has(prefix)) return prefix
  }
  return null
}

const NON_PHONE_JID_RE = /@(lid|g\.us|newsletter|broadcast)$/i

export function isPhoneJid(jid: string): boolean {
  return /@(s\.whatsapp\.net|c\.us)$/i.test(jid)
}

/**
 * Turns user- or lead-supplied input into international WhatsApp digits (no "+").
 * A number typed without a country code ("7262887683", "07262887683") gets the default
 * country code; a "+" / "00" prefix or a WhatsApp phone JID is taken as already international.
 * Returns null for anything that is not a phone number, including @lid / group / channel IDs.
 */
export function normalizeWhatsAppDigits(
  raw: string | null | undefined,
  defaultCountryCode: string = defaultWaCountryCode(),
): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || NON_PHONE_JID_RE.test(trimmed)) return null

  const isJid = trimmed.includes('@')
  // Drop the domain and any device suffix ("9198…:12@s.whatsapp.net").
  const bare = trimmed.replace(/@.+$/, '').split(':')[0].trim()
  const explicitInternational = bare.startsWith('+') || bare.startsWith('00')
  let digits = bare.replace(/\D/g, '')
  if (bare.startsWith('00')) digits = digits.slice(2)

  if (!isJid && !explicitInternational) {
    const cc = defaultCountryCode.replace(/\D/g, '')
    if (cc) {
      if (digits.length === 11 && digits.startsWith('0')) digits = cc + digits.slice(1)
      else if (digits.length === 10) digits = cc + digits
    }
  }

  if (digits.length < 7 || digits.length > 15) return null
  return digits
}

export type WhatsAppRecipient =
  | { kind: 'phone'; jid: string; digits: string }
  | { kind: 'lid' | 'group'; jid: string; digits: null }

/**
 * Where a message should go: a phone number (with its digits for wa.me links and opt-out
 * checks), or an existing private-ID / group chat, which is sent to as-is.
 * Channels and status broadcasts cannot be messaged and return null.
 */
export function resolveWhatsAppRecipient(
  raw: string | null | undefined,
  defaultCountryCode?: string,
): WhatsAppRecipient | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (/@lid$/i.test(trimmed)) return { kind: 'lid', jid: trimmed.replace(/:\d+(?=@)/, ''), digits: null }
  if (/@g\.us$/i.test(trimmed)) return { kind: 'group', jid: trimmed, digits: null }
  if (/@(newsletter|broadcast)$/i.test(trimmed)) return null
  const digits = normalizeWhatsAppDigits(trimmed, defaultCountryCode)
  if (!digits) return null
  return { kind: 'phone', jid: `${digits}@s.whatsapp.net`, digits }
}

/** Short label for a chat ID in the UI: "+917262887683", "Group", "Private WhatsApp ID". */
export function describeWhatsAppChatId(chatId: string | null | undefined): string {
  if (!chatId) return ''
  if (/@g\.us$/i.test(chatId)) return 'WhatsApp group'
  if (/@lid$/i.test(chatId)) return 'Private WhatsApp ID'
  if (/@newsletter$/i.test(chatId)) return 'WhatsApp channel'
  const digits = chatId.replace(/@.+$/, '').split(':')[0].replace(/\D/g, '')
  return digits ? `+${digits}` : chatId
}
