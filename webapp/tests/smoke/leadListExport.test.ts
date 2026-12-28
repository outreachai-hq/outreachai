// Lead list → CSV download: the CSV builder and GET /api/lead-lists/:id/export.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { prisma } from '@/lib/prisma'
import { auth } from '@/lib/auth'
import { GET as exportList } from '@/app/api/lead-lists/[id]/export/route'
import { buildLeadsCsv, csvCell, leadCsvFileName, type CsvLead } from '@/lib/leadCsv'
import { parseCsv } from '@/lib/contactImport'

function lead(overrides: Partial<CsvLead & { id: string }> = {}): CsvLead & { id: string } {
  return {
    id: 'lead-1',
    firstName: 'Priya',
    lastName: 'Nair',
    email: 'priya@apex.io',
    company: 'Apex, Inc.',
    linkedinUrl: 'https://linkedin.com/in/priya',
    phone: '+919876543210',
    headline: 'Head of "Growth"',
    status: 'pending',
    score: 82,
    tags: ['hot', 'india'],
    customFields: { industry_tier: 'A' },
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    ...overrides,
  }
}

function callExport(id: string) {
  return exportList(new Request(`http://x/api/lead-lists/${id}/export`) as never, {
    params: Promise.resolve({ id }),
  })
}

describe('csvCell', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('Apex, Inc.')).toBe('"Apex, Inc."')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('a\nb')).toBe('"a\nb"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(7)).toBe('7')
  })

  it('neutralises spreadsheet formulas but keeps phone numbers', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvCell('+cmd|calc')).toBe("'+cmd|calc")
    expect(csvCell('+919876543210')).toBe('+919876543210')
    expect(csvCell('+91 98765-43210')).toBe('+91 98765-43210')
  })
})

describe('buildLeadsCsv', () => {
  it('uses import-compatible columns, adds custom fields and round-trips through the importer', () => {
    const csv = buildLeadsCsv([lead(), lead({ id: 'lead-2', firstName: 'Ravi', customFields: { region: 'South' } })])
    expect(csv.startsWith('\uFEFF')).toBe(true)

    const rows = parseCsv(csv)
    expect(rows[0]).toEqual([
      'firstName', 'lastName', 'linkedinUrl', 'email', 'company', 'phone',
      'headline', 'status', 'score', 'tags', 'createdAt', 'industry_tier', 'region',
    ])
    expect(rows[1]).toEqual([
      'Priya', 'Nair', 'https://linkedin.com/in/priya', 'priya@apex.io', 'Apex, Inc.', '+919876543210',
      'Head of "Growth"', 'pending', '82', 'hot; india', '2026-12-01T10:00:00.000Z', 'A', '',
    ])
    expect(rows[2][0]).toBe('Ravi')
    expect(rows[2][12]).toBe('South')
  })

  it('returns just the header for an empty list', () => {
    const rows = parseCsv(buildLeadsCsv([])).filter((r) => r.some((c) => c !== ''))
    expect(rows).toHaveLength(1)
  })
})

describe('leadCsvFileName', () => {
  it('makes a safe file name', () => {
    expect(leadCsvFileName('Founders Q3 / India')).toBe('Founders-Q3-India-leads.csv')
    expect(leadCsvFileName('"; rm -rf')).toBe('rm-rf-leads.csv')
    expect(leadCsvFileName('!!!')).toBe('lead-list-leads.csv')
  })
})

describe('GET /api/lead-lists/:id/export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({ user: { id: 'user-1', email: 'u@x.com' } } as never)
    vi.mocked(prisma.agentRun.findMany).mockResolvedValue([])
  })

  it('returns 401 when signed out', async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never)
    const res = await callExport('list-1')
    expect(res.status).toBe(401)
    expect(prisma.leadList.findFirst).not.toHaveBeenCalled()
  })

  it("returns 404 for a list that isn't yours", async () => {
    vi.mocked(prisma.leadList.findFirst).mockResolvedValue(null)
    const res = await callExport('someone-elses')
    expect(res.status).toBe(404)
    expect(vi.mocked(prisma.leadList.findFirst).mock.calls[0][0]).toMatchObject({
      where: { id: 'someone-elses', userId: 'user-1' },
    })
  })

  it('downloads the leads as a CSV attachment', async () => {
    vi.mocked(prisma.leadList.findFirst).mockResolvedValue({ name: 'Founders Q3', leads: [lead()] } as never)
    const res = await callExport('list-1')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/csv')
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="Founders-Q3-leads.csv"')
    const rows = parseCsv(await res.text())
    expect(rows[1].slice(0, 6)).toEqual([
      'Priya', 'Nair', 'https://linkedin.com/in/priya', 'priya@apex.io', 'Apex, Inc.', '+919876543210',
    ])
  })

  // PAYMENTS OFF: contacts are never masked. Change it.skip back to it when payments return.
  it.skip('keeps locked Automate Agent contacts masked, but shows unlocked ones', async () => {
    vi.mocked(prisma.leadList.findFirst).mockResolvedValue({
      name: 'Agent leads',
      leads: [
        lead({ id: 'locked', email: 'secret@hidden.io', phone: '+911111111111' }),
        lead({ id: 'paid', firstName: 'Ravi', email: 'ravi@open.io' }),
        lead({ id: 'manual', firstName: 'Asha', email: 'asha@csv.io' }),
      ],
    } as never)
    vi.mocked(prisma.agentRun.findMany).mockResolvedValue([
      { leadId: 'locked', currentStep: 'research', replyClass: null, meetingVerified: false, outcomes: [] },
      {
        leadId: 'paid', currentStep: 'send', replyClass: null, meetingVerified: false,
        outcomes: [{ type: 'contact_unlocked', status: 'charged' }],
      },
    ] as never)

    const text = await (await callExport('list-1')).text()
    expect(text).not.toContain('secret@hidden.io')
    expect(text).not.toContain('+911111111111')
    expect(text).toContain('ravi@open.io')
    expect(text).toContain('asha@csv.io')

    const rows = parseCsv(text)
    const locked = rows.find((r) => r[3]?.startsWith('s••••'))
    expect(locked).toBeDefined()
    expect(locked?.[2]).toBe('') // LinkedIn URL hidden
    expect(locked?.[5]).toBe('') // phone hidden
  })
})
