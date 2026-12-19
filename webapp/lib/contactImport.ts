// Turns an uploaded contact sheet (CSV / Excel rows / pasted text) into
// recipients. Works with or without a header row: columns are recognised by
// their header when present, and every row is also scanned for anything that
// looks like an email or phone number, so messy files still work.

export interface ImportedContact {
  email: string | null
  phone: string | null
  firstName: string | null
  lastName: string | null
  company: string | null
}

export interface ImportResult {
  contacts: ImportedContact[]
  emailCount: number
  phoneCount: number
  skippedRows: number
  hasHeader: boolean
}

export const MAX_IMPORT_ROWS = 5000

const EMAIL_IN_TEXT_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i
const PHONE_SHAPE_RE = /^\+?[\d\s().\-/]+$/

type Role = 'email' | 'phone' | 'firstName' | 'lastName' | 'name' | 'company'

const HEADER_PATTERNS: Array<[Role, RegExp]> = [
  ['email', /e-?mail/],
  ['firstName', /^(first|given|f)[\s_-]*name$|^fname$|^first$/],
  ['lastName', /^(last|family|sur)[\s_-]*name$|^surname$|^lname$|^last$/],
  ['company', /company|organi[sz]ation|business|firm|employer|^org$/],
  ['phone', /phone|mobile|whats\s*app|^wa$|cell|^tel|contact[\s_-]*(no|number)|^number$|^mob/],
  ['name', /name|contact|person|customer|client/],
]

function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return ''
  return String(v).trim()
}

function clip(s: string, max = 100): string {
  return s.length > max ? s.slice(0, max) : s
}

export function findEmail(text: string): string | null {
  const m = text.match(EMAIL_IN_TEXT_RE)
  return m ? m[0].toLowerCase() : null
}

/** Returns the number as typed (keeping a leading +) if it has 7–15 digits. */
export function findPhone(text: string): string | null {
  const t = text.trim()
  if (!t || !PHONE_SHAPE_RE.test(t)) return null
  const digits = t.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15) return null
  return t.startsWith('+') ? `+${digits}` : digits
}

function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n')
  const counts: Array<[string, number]> = [',', ';', '\t', '|'].map((d) => [d, sample.split(d).length - 1])
  counts.sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, auto-detected delimiter. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const delim = detectDelimiter(src)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else inQuotes = false
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"' && field === '') { inQuotes = true; continue }
    if (ch === delim) { row.push(field); field = ''; continue }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field); field = ''
      rows.push(row); row = []
      continue
    }
    field += ch
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

function roleForHeader(cell: string): Role | null {
  const h = cell.toLowerCase().trim()
  if (!h) return null
  for (const [role, re] of HEADER_PATTERNS) if (re.test(h)) return role
  return null
}

export function extractContacts(rawRows: unknown[][]): ImportResult {
  const rows = rawRows
    .map((r) => (Array.isArray(r) ? r.map(cellText) : []))
    .filter((r) => r.some((c) => c !== ''))
    .slice(0, MAX_IMPORT_ROWS + 1)

  const empty: ImportResult = { contacts: [], emailCount: 0, phoneCount: 0, skippedRows: 0, hasHeader: false }
  if (rows.length === 0) return empty

  const first = rows[0]
  const firstHasData = first.some((c) => findEmail(c) || findPhone(c))
  const headerRoles = first.map(roleForHeader)
  const hasHeader = !firstHasData && headerRoles.some(Boolean)

  const columnOf: Partial<Record<Role, number>> = {}
  if (hasHeader) {
    headerRoles.forEach((role, idx) => {
      if (role && columnOf[role] === undefined) columnOf[role] = idx
    })
  }

  const dataRows = (hasHeader ? rows.slice(1) : rows).slice(0, MAX_IMPORT_ROWS)
  const seen = new Set<string>()
  const contacts: ImportedContact[] = []
  let skippedRows = 0

  for (const row of dataRows) {
    const at = (role: Role) => (columnOf[role] !== undefined ? row[columnOf[role]!] ?? '' : '')

    let email = findEmail(at('email'))
    let phone = findPhone(at('phone'))
    const used = new Set<number>()
    if (columnOf.email !== undefined && email) used.add(columnOf.email)
    if (columnOf.phone !== undefined && phone) used.add(columnOf.phone)

    row.forEach((cell, idx) => {
      if (!email) {
        const e = findEmail(cell)
        if (e) { email = e; used.add(idx); return }
      }
      // A labelled phone column is trusted, so an ID column is never mistaken for a number.
      if (!phone && columnOf.phone === undefined && !findEmail(cell)) {
        const p = findPhone(cell)
        if (p) { phone = p; used.add(idx) }
      }
    })

    if (!email && !phone) { skippedRows++; continue }

    let firstName = at('firstName') || null
    let lastName = at('lastName') || null
    if (!firstName) {
      let full = at('name')
      if (!full && !hasHeader) {
        // No header: the first text cell that is not the email/phone is the name.
        full = row.find((c, idx) => !used.has(idx) && /[a-z]/i.test(c) && !findEmail(c)) ?? ''
      }
      if (full) {
        const parts = full.split(/\s+/).filter(Boolean)
        firstName = parts[0] ?? null
        if (!lastName && parts.length > 1) lastName = parts.slice(1).join(' ')
      }
    }
    const company = at('company') || null

    const key = `${email ?? ''}|${phone ? phone.replace(/\D/g, '') : ''}`
    if (seen.has(key)) { skippedRows++; continue }
    seen.add(key)

    contacts.push({
      email,
      phone,
      firstName: firstName ? clip(firstName) : null,
      lastName: lastName ? clip(lastName) : null,
      company: company ? clip(company) : null,
    })
  }

  return {
    contacts,
    emailCount: contacts.filter((c) => c.email).length,
    phoneCount: contacts.filter((c) => c.phone).length,
    skippedRows,
    hasHeader,
  }
}

/** Fills {{firstName}} / {{company}} etc. the same way the senders do, for previews. */
export function previewMessage(template: string, c: Pick<ImportedContact, 'firstName' | 'lastName' | 'company'> | null): string {
  const first = c?.firstName || 'there'
  const fullName = `${c?.firstName ?? ''} ${c?.lastName ?? ''}`.trim() || 'there'
  return template
    .replace(/\{\{\s*firstName\s*\}\}/gi, first)
    .replace(/\{\{\s*lastName\s*\}\}/gi, c?.lastName || '')
    .replace(/\{\{\s*name\s*\}\}/gi, fullName)
    .replace(/\{\{\s*company\s*\}\}/gi, c?.company || 'your team')
}
