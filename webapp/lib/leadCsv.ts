/**
 * Lead list → CSV export.
 *
 * The first six columns match the lead import format (firstName, lastName,
 * linkedinUrl, email, company, phone), so a downloaded file can be imported
 * into another list as-is. Custom field values follow as extra columns.
 */

export interface CsvLead {
  firstName: string
  lastName: string | null
  email: string | null
  company: string | null
  linkedinUrl: string | null
  phone: string | null
  headline: string | null
  status: string
  score: number
  tags: string[]
  customFields: unknown
  createdAt: Date | string
}

const BASE_COLUMNS = [
  'firstName',
  'lastName',
  'linkedinUrl',
  'email',
  'company',
  'phone',
  'headline',
  'status',
  'score',
  'tags',
  'createdAt',
] as const

// A plain phone number or number ("+91 98765-43210", "-5") is safe to leave as-is.
const NUMBER_LIKE = /^[+-]?[\d\s().-]+$/

/**
 * Quotes one CSV cell. Cells that a spreadsheet would run as a formula
 * (=, +, -, @, tab or carriage return at the start) get a leading apostrophe,
 * except plain numbers and phone numbers, so "+919876543210" stays intact.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  let text = typeof value === 'string' ? value : String(value)
  if (/^[=+\-@\t\r]/.test(text) && !NUMBER_LIKE.test(text)) {
    text = `'${text}`
  }
  if (/[",\r\n]/.test(text) || text !== text.trim()) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

function customFieldsOf(lead: CsvLead): Record<string, unknown> {
  const raw = lead.customFields
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  return {}
}

function customValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export function buildLeadsCsv(leads: CsvLead[]): string {
  const customKeys: string[] = []
  const seen = new Set<string>()
  for (const lead of leads) {
    for (const key of Object.keys(customFieldsOf(lead))) {
      if (!seen.has(key)) {
        seen.add(key)
        customKeys.push(key)
      }
    }
  }

  const header = [...BASE_COLUMNS, ...customKeys].map(csvCell).join(',')
  const rows = leads.map((lead) => {
    const custom = customFieldsOf(lead)
    const createdAt =
      lead.createdAt instanceof Date ? lead.createdAt.toISOString() : String(lead.createdAt ?? '')
    const base = [
      lead.firstName,
      lead.lastName,
      lead.linkedinUrl,
      lead.email,
      lead.company,
      lead.phone,
      lead.headline,
      lead.status,
      lead.score,
      (lead.tags ?? []).join('; '),
      createdAt,
    ]
    return [...base, ...customKeys.map((key) => customValue(custom[key]))].map(csvCell).join(',')
  })

  // BOM so Excel opens UTF-8 (Hindi names, accents) correctly. Our importer strips it.
  return '\uFEFF' + [header, ...rows].join('\r\n') + '\r\n'
}

/** "Founders Q3 / India" → "Founders-Q3-India-leads.csv" */
export function leadCsvFileName(listName: string): string {
  const slug = listName
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60)
  return `${slug || 'lead-list'}-leads.csv`
}
