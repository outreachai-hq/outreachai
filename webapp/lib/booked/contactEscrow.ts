import { getTierUnitCents } from '@/lib/billing/stripe'

const UNLOCKED_STEPS = new Set([
  'booking',
  'meeting_proposed',
  'meeting_verified',
  'completed',
])

const UNLOCKED_OUTCOME_TYPES = new Set([
  'positive_reply',
  'meeting_verified',
  'contact_unlocked',
])

export interface EscrowedLeadFields {
  id?: string
  firstName: string
  lastName: string | null
  email: string | null
  phone?: string | null
  company: string | null
  headline?: string | null
  score?: number
  linkedinUrl?: string | null
}

export interface EscrowCheckInput {
  currentStep: string
  replyClass?: string | null
  meetingVerified?: boolean
  outcomes?: Array<{ type: string; status: string }>
}

export type UnlockReason = 'verified_meeting' | 'positive_reply' | 'paid_unlock' | null

/**
 * Determines whether raw contact PII (full surname, email, domain, LinkedIn URL)
 * is unlocked for a given AgentRun, preventing disintermediation at the $0.05 research step.
 */
export function getRunUnlockReason(run: EscrowCheckInput): UnlockReason {
  const chargedTypes = new Set(
    (run.outcomes ?? []).filter((o) => o.status === 'charged').map((o) => o.type),
  )

  if (run.meetingVerified || chargedTypes.has('meeting_verified')) {
    return 'verified_meeting'
  }
  if (chargedTypes.has('contact_unlocked')) {
    return 'paid_unlock'
  }
  if (
    run.replyClass === 'interested' ||
    UNLOCKED_STEPS.has(run.currentStep) ||
    chargedTypes.has('positive_reply')
  ) {
    return 'positive_reply'
  }
  if ((run.outcomes ?? []).some((o) => UNLOCKED_OUTCOME_TYPES.has(o.type) && o.status === 'charged')) {
    return 'paid_unlock'
  }
  return null
}

export function isRunContactUnlocked(run: EscrowCheckInput): boolean {
  return getRunUnlockReason(run) !== null
}

/**
 * Masks an email address so neither the username nor the company domain can be scraped
 * (e.g. `priya.nair@apextreasury.io` -> `p••••@a•••••••.io`).
 */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const trimmed = email.trim()
  const atIdx = trimmed.indexOf('@')
  if (atIdx <= 0) return '••••@••••.com'

  const local = trimmed.slice(0, atIdx)
  const domainFull = trimmed.slice(atIdx + 1)
  const dotIdx = domainFull.lastIndexOf('.')
  const domainRoot = dotIdx > 0 ? domainFull.slice(0, dotIdx) : domainFull
  const tld = dotIdx > 0 ? domainFull.slice(dotIdx) : '.com'

  const localPrefix = local.slice(0, 1)
  const domainPrefix = domainRoot.slice(0, 1)
  return `${localPrefix}••••@${domainPrefix}••••••${tld}`
}

/**
 * Masks a company name while preserving recognizable structure
 * (e.g. `Apex Treasury US` -> `Ap•• Tr•••••• US`) so scrapers cannot search LinkedIn by company + first name.
 */
export function maskCompany(company: string | null | undefined): string | null {
  if (!company) return null
  const words = company.trim().split(/\s+/)
  return words
    .map((word) => {
      if (word.length <= 2) return word
      const keep = word.length >= 5 ? 2 : 1
      return `${word.slice(0, keep)}${'•'.repeat(Math.min(6, word.length - keep))}`
    })
    .join(' ')
}

export function maskLastName(lastName: string | null | undefined): string | null {
  if (!lastName) return null
  const clean = lastName.trim()
  if (!clean) return null
  return `${clean.slice(0, 1)}.`
}

export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 4) return '••••••'
  return `+${digits.slice(0, 2)} •••• ••${digits.slice(-2)}`
}

export function applyContactEscrowToLead<T extends EscrowedLeadFields>(
  lead: T,
  unlocked: boolean,
): T {
  if (unlocked) return lead
  // PAYMENTS OFF: contact details are shown without paying to unlock them.
  return lead
  // return {
  //   ...lead,
  //   lastName: maskLastName(lead.lastName),
  //   email: maskEmail(lead.email),
  //   company: maskCompany(lead.company),
  //   ...(Object.prototype.hasOwnProperty.call(lead, 'phone') ? { phone: maskPhone(lead.phone) } : {}),
  //   ...(Object.prototype.hasOwnProperty.call(lead, 'linkedinUrl') ? { linkedinUrl: null } : {}),
  // }
}

export function getUnlockBuyoutPriceCents(priorMonthlyUnlocks = 0): number {
  return getTierUnitCents('contact_unlocked', priorMonthlyUnlocks)
}
