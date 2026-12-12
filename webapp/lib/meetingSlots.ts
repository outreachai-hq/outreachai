// Timezone-correct meeting slot generation + validation, shared by the public
// slots endpoint and the booking endpoint so the server never accepts a time
// the page would not have offered (past, outside weeklyHours, too far ahead).

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

/** Bookings further ahead than this are rejected. */
export const MAX_BOOKING_DAYS_AHEAD = 90

export interface SlotPage {
  duration: number
  timezone: string
  weeklyHours: unknown
  bufferMins: number
}

export interface Slot {
  startAt: Date
  endAt: Date
}

function safeTimezone(tz: string | null | undefined): string {
  if (!tz) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return 'UTC'
  }
}

/** Offset (ms) of `tz` from UTC at the given instant. Positive east of UTC. */
function tzOffsetMs(instantMs: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instantMs))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  const wallAsUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  )
  return wallAsUtc - (instantMs - (instantMs % 1000))
}

/** The UTC instant at which the wall clock in `tz` reads y-m-d 00:00 + `minutes`. */
export function zonedWallTimeToUtc(
  year: number,
  month: number,
  day: number,
  minutes: number,
  tz: string,
): Date {
  const zone = safeTimezone(tz)
  const wall = Date.UTC(year, month - 1, day, 0, minutes)
  // Two passes settle DST transitions (the offset at the guess may differ).
  let ts = wall - tzOffsetMs(wall, zone)
  ts = wall - tzOffsetMs(ts, zone)
  return new Date(ts)
}

/** YYYY-MM-DD of `instant` as seen in `tz`. */
export function localDateInTz(instant: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: safeTimezone(tz),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant)
}

/** Every slot the page's weeklyHours define on a local date (YYYY-MM-DD) in its timezone. */
export function candidateSlotsForDate(page: SlotPage, dateStr: string): Slot[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!match) return []
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]

  const dayKey = DAY_KEYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()]
  const weekly = (page.weeklyHours ?? {}) as Record<string, unknown>
  const ranges = Array.isArray(weekly[dayKey]) ? (weekly[dayKey] as unknown[]) : []
  const duration = Math.max(5, Math.floor(page.duration || 30))
  const tz = safeTimezone(page.timezone)

  const slots: Slot[] = []
  for (const range of ranges) {
    if (!Array.isArray(range) || range.length < 2) continue
    const startHour = Number(range[0])
    const endHour = Number(range[1])
    if (!Number.isFinite(startHour) || !Number.isFinite(endHour)) continue

    let current = Math.round(startHour * 60)
    const end = Math.round(endHour * 60)
    while (current + duration <= end) {
      const startAt = zonedWallTimeToUtc(year, month, day, current, tz)
      slots.push({ startAt, endAt: new Date(startAt.getTime() + duration * 60_000) })
      current += duration
    }
  }
  return slots
}

/** True when `startAt` is a slot the page offers, after the notice buffer and within the booking horizon. */
export function isSlotOffered(page: SlotPage, startAt: Date, now: Date = new Date()): boolean {
  const t = startAt.getTime()
  if (!Number.isFinite(t)) return false
  if (t <= now.getTime() + Math.max(0, page.bufferMins) * 60_000) return false
  if (t > now.getTime() + MAX_BOOKING_DAYS_AHEAD * 86_400_000) return false
  const dateStr = localDateInTz(startAt, page.timezone)
  return candidateSlotsForDate(page, dateStr).some((s) => s.startAt.getTime() === t)
}

/** "9:00 AM GMT+5:30" — the slot's time in the host's timezone, labelled so guests are not misled. */
export function formatSlotLabel(startAt: Date, tz: string): string {
  return startAt.toLocaleTimeString('en-US', {
    timeZone: safeTimezone(tz),
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  })
}
