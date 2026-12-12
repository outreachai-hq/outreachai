import { describe, expect, it } from 'vitest'
import {
  candidateSlotsForDate,
  formatSlotLabel,
  isSlotOffered,
  localDateInTz,
  zonedWallTimeToUtc,
} from '@/lib/meetingSlots'

const istPage = {
  duration: 30,
  timezone: 'Asia/Kolkata',
  bufferMins: 15,
  weeklyHours: { mon: [[9, 17]], tue: [[9, 17]] },
}

describe('meetingSlots', () => {
  it('interprets weeklyHours in the page timezone, not UTC', () => {
    // Tue 15 Dec 2026, 09:00 IST == 03:30 UTC
    const slots = candidateSlotsForDate(istPage, '2026-12-15')
    expect(slots).toHaveLength(16)
    expect(slots[0].startAt.toISOString()).toBe('2026-12-15T03:30:00.000Z')
    expect(slots[15].endAt.toISOString()).toBe('2026-12-15T11:30:00.000Z')
    expect(formatSlotLabel(slots[0].startAt, 'Asia/Kolkata')).toMatch(/^9:00\s?AM GMT\+5:30$/)
  })

  it('returns no slots on days without hours or for malformed dates', () => {
    expect(candidateSlotsForDate(istPage, '2026-12-13')).toEqual([]) // Sunday
    expect(candidateSlotsForDate(istPage, '13-12-2026')).toEqual([])
  })

  it('handles DST transitions (America/New_York, spring forward 8 Mar 2026)', () => {
    expect(zonedWallTimeToUtc(2026, 3, 6, 9 * 60, 'America/New_York').toISOString()).toBe(
      '2026-03-06T14:00:00.000Z', // EST, UTC-5
    )
    expect(zonedWallTimeToUtc(2026, 3, 9, 9 * 60, 'America/New_York').toISOString()).toBe(
      '2026-03-09T13:00:00.000Z', // EDT, UTC-4
    )
  })

  it('maps an instant to the local calendar date of the page', () => {
    // 20:00 UTC on the 14th is already the 15th in IST
    expect(localDateInTz(new Date('2026-12-14T20:00:00.000Z'), 'Asia/Kolkata')).toBe('2026-12-15')
  })

  it('accepts only offered, future, in-horizon slots', () => {
    const now = new Date('2026-12-10T00:00:00.000Z')
    expect(isSlotOffered(istPage, new Date('2026-12-15T03:30:00.000Z'), now)).toBe(true)
    // past
    expect(isSlotOffered(istPage, new Date('2026-12-08T03:30:00.000Z'), now)).toBe(false)
    // off the 30-minute grid
    expect(isSlotOffered(istPage, new Date('2026-12-15T03:37:00.000Z'), now)).toBe(false)
    // outside hours (02:00 UTC = 07:30 IST)
    expect(isSlotOffered(istPage, new Date('2026-12-15T02:00:00.000Z'), now)).toBe(false)
    // inside the notice buffer
    expect(isSlotOffered(istPage, new Date('2026-12-15T03:30:00.000Z'), new Date('2026-12-15T03:20:00.000Z'))).toBe(false)
    // beyond the 90-day horizon
    expect(isSlotOffered(istPage, new Date('2027-06-15T03:30:00.000Z'), now)).toBe(false)
  })

  it('falls back to UTC for an invalid timezone instead of throwing', () => {
    const slots = candidateSlotsForDate({ ...istPage, timezone: 'Not/AZone' }, '2026-12-15')
    expect(slots[0].startAt.toISOString()).toBe('2026-12-15T09:00:00.000Z')
  })
})
