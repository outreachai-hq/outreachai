// In-memory sliding-window rate limiter per IP for public booking protection (Phase 5.4)
const BOOK_RATE_WINDOW_MS = 10 * 60 * 1000
const BOOK_RATE_MAX = 12
const ipBuckets = new Map<string, number[]>()

export function checkBookingRateLimit(ip: string): boolean {
  const now = Date.now()
  const cutoff = now - BOOK_RATE_WINDOW_MS
  const hits = (ipBuckets.get(ip) ?? []).filter((ts) => ts > cutoff)
  if (hits.length >= BOOK_RATE_MAX) {
    ipBuckets.set(ip, hits)
    return false
  }
  hits.push(now)
  ipBuckets.set(ip, hits)
  return true
}

export function resetBookingRateLimiterForTests(): void {
  ipBuckets.clear()
}
