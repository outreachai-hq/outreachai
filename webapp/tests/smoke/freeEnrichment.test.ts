import { describe, it, expect } from 'vitest'
import { extractEmails, extractPhones, classifyEmail } from '@/lib/freeEnrichment'
import { isSafePublicUrl } from '@/lib/mcporter'

describe('freeEnrichment extractors & filters', () => {
  it('extracts mailto links, plain emails, and obfuscated [at]/[dot] personal emails', () => {
    const html = `<a href="mailto:Vikash.Rao%40gmail.com">Email</a><img src="logo@2x.png" />`
    const text = `Contact me at dev [at] mysite [dot] io or noreply@example.com or n@pdfartifact.in`

    const emails = extractEmails(text, html)
    expect(emails).toContain('vikash.rao@gmail.com')
    expect(emails).toContain('dev@mysite.io')
    expect(emails).not.toContain('logo@2x.png')
    expect(emails).not.toContain('noreply@example.com')
    expect(emails).not.toContain('n@pdfartifact.in')
  })

  it('extracts tel links and visible phone numbers while filtering dummy and duplicate numbers', () => {
    const html = `<a href="tel:+91 91060 18026">Call</a><span>+91 98765 43210</span>`
    const text = `Office: +91 91060 18026 Alt: 9106018026 Fake: 1234567890 Year: 2026`

    const phones = extractPhones(text, html)
    expect(phones).toEqual(['+91 91060 18026'])
  })

  it('classifies personal, generic, and work email types accurately', () => {
    expect(classifyEmail('rahul@gmail.com')).toBe('personal')
    expect(classifyEmail('hello@startup.in')).toBe('generic')
    expect(classifyEmail('bhavik@otpless.com')).toBe('work')
  })

  it('blocks private/localhost URLs to prevent SSRF', () => {
    expect(isSafePublicUrl('https://otpless.com/contact')).toBe(true)
    expect(isSafePublicUrl('http://localhost:3000/api')).toBe(false)
    expect(isSafePublicUrl('http://127.0.0.1:5432')).toBe(false)
    expect(isSafePublicUrl('http://192.168.1.1/admin')).toBe(false)
    expect(isSafePublicUrl('file:///etc/passwd')).toBe(false)
  })
})
