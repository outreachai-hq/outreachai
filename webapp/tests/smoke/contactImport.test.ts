import { describe, it, expect } from 'vitest'
import { extractContacts, findPhone, parseCsv, previewMessage } from '@/lib/contactImport'

describe('parseCsv', () => {
  it('handles quoted fields, escaped quotes and CRLF', () => {
    const rows = parseCsv('Name,Note\r\n"Sharma, Rahul","said ""hi"""\r\n')
    expect(rows).toEqual([['Name', 'Note'], ['Sharma, Rahul', 'said "hi"']])
  })

  it('detects semicolon and tab delimiters', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']])
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']])
  })

  it('strips a UTF-8 BOM (Excel CSV export)', () => {
    expect(parseCsv('\uFEFFEmail\nx@y.com')[0]).toEqual(['Email'])
  })
})

describe('findPhone', () => {
  it('accepts formatted numbers and keeps a leading +', () => {
    expect(findPhone('+91 98765-43210')).toBe('+919876543210')
    expect(findPhone('(987) 654 3210')).toBe('9876543210')
  })

  it('rejects text, too-short and too-long values', () => {
    expect(findPhone('call me')).toBeNull()
    expect(findPhone('12345')).toBeNull()
    expect(findPhone('1234567890123456')).toBeNull()
  })
})

describe('extractContacts', () => {
  it('maps columns by header names in any order', () => {
    const r = extractContacts([
      ['Company', 'Mobile No', 'Full Name', 'Email Address'],
      ['Acme', '+919876543210', 'Rahul Sharma', 'Rahul@Example.com'],
    ])
    expect(r.hasHeader).toBe(true)
    expect(r.contacts).toEqual([
      { email: 'rahul@example.com', phone: '+919876543210', firstName: 'Rahul', lastName: 'Sharma', company: 'Acme' },
    ])
  })

  it('works without a header row by scanning cells', () => {
    const r = extractContacts([
      ['Priya', 'priya@example.com', '9812345678'],
      ['amit@example.com'],
      ['+14155550123'],
    ])
    expect(r.hasHeader).toBe(false)
    expect(r.emailCount).toBe(2)
    expect(r.phoneCount).toBe(2)
    expect(r.contacts[0]).toMatchObject({ firstName: 'Priya', email: 'priya@example.com', phone: '9812345678' })
  })

  it('trusts a labelled phone column and ignores numeric IDs elsewhere', () => {
    const r = extractContacts([
      ['Customer ID', 'Name', 'Phone'],
      ['10023456', 'Neha', ''],
    ])
    expect(r.contacts).toEqual([])
    expect(r.skippedRows).toBe(1)
  })

  it('skips rows with no email or phone and repeated rows', () => {
    const r = extractContacts([
      ['Name', 'Email'],
      ['A', 'a@x.com'],
      ['B', ''],
      ['A again', 'a@x.com'],
    ])
    expect(r.contacts).toHaveLength(1)
    expect(r.skippedRows).toBe(2)
  })

  it('accepts numbers and nulls from Excel cells', () => {
    const r = extractContacts([
      ['Name', 'Phone'],
      ['Ravi', 919876543210 as unknown as string],
      [null, null],
    ])
    expect(r.contacts).toEqual([{ email: null, phone: '919876543210', firstName: 'Ravi', lastName: null, company: null }])
  })

  it('returns an empty result for an empty file', () => {
    expect(extractContacts([]).contacts).toEqual([])
  })
})

describe('previewMessage', () => {
  it('fills placeholders and falls back to friendly defaults', () => {
    expect(previewMessage('Hi {{firstName}} at {{company}}', { firstName: 'Rahul', lastName: null, company: 'Acme' }))
      .toBe('Hi Rahul at Acme')
    expect(previewMessage('Hi {{firstName}} at {{company}}', null)).toBe('Hi there at your team')
  })
})
