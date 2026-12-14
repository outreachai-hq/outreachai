export class UnsafeOutboundUrlError extends Error {
  readonly statusCode = 400
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeOutboundUrlError'
  }
}

/**
 * Validates an outbound webhook or external media URL against SSRF vectors:
 * - Only `http:` / `https:` schemes allowed (`https:` required in production unless `ALLOW_HTTP_WEBHOOKS === 'true'`)
 * - Blocks `localhost`, `.local`, `.internal`, integer/octal/hex IP literals
 * - Blocks private, loopback, link-local, metadata, CGNAT, multicast IPv4 ranges
 * - Blocks IPv6 loopback `[::1]`, unspecified `[::]`, link-local `fe80:*`, unique-local `fc00:*`/`fd00:*`, and IPv4-mapped `::ffff:*`
 */
export function assertSafeOutboundUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: URL is required')
  }

  const trimmed = rawUrl.trim()

  // Inspect raw host before WHATWG URL canonicalizes integer/hex/octal/short IPv4 literals
  const rawHostMatch = trimmed.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/(?:[^/@?#]*@)?(\[[^\]]*\]|[^/:?#]+)/)
  if (rawHostMatch) {
    const rawHost = rawHostMatch[1].toLowerCase().replace(/\.+$/, '')
    if (!rawHost.startsWith('[')) {
      if (/^\d+$/.test(rawHost) || /^0x[0-9a-f]+$/i.test(rawHost)) {
        throw new UnsafeOutboundUrlError('Invalid outbound URL: integer and hex IP literals are blocked')
      }
      const parts = rawHost.split('.')
      const allNumericOrHex = parts.every((p) => /^\d+$/.test(p) || /^0x[0-9a-f]+$/i.test(p))
      if (allNumericOrHex) {
        if (parts.length !== 4) {
          throw new UnsafeOutboundUrlError('Invalid outbound URL: non-standard IP literal is blocked')
        }
        for (const p of parts) {
          if (/^0x/i.test(p) || (p.length > 1 && p.startsWith('0'))) {
            throw new UnsafeOutboundUrlError('Invalid outbound URL: hex and octal IP literals are blocked')
          }
        }
      }
    }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: malformed URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: only http:// and https:// protocols are permitted')
  }

  if (
    process.env.NODE_ENV === 'production' &&
    parsed.protocol !== 'https:' &&
    process.env.ALLOW_HTTP_WEBHOOKS !== 'true'
  ) {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: https:// is required in production')
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
  if (!host) {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: hostname is required')
  }

  if (
    host === 'localhost' ||
    host === 'metadata' ||
    host === 'instance-data' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    throw new UnsafeOutboundUrlError('Invalid outbound URL: internal and localhost hostnames are blocked')
  }

  // IPv6 checks (any host containing ':')
  if (host.includes(':')) {
    if (
      host === '::1' ||
      host === '::' ||
      /^0*(:0*)+$/.test(host) ||
      /^(0*:)+0*1$/.test(host) ||
      /^fe[89ab][0-9a-f]*:/i.test(host) ||
      /^f[cd][0-9a-f]*:/i.test(host) ||
      host.includes('::ffff:') ||
      /^(0+:){1,5}ffff:/i.test(host) ||
      /^::\d+\./.test(host) ||
      /^::[0-9a-f]{1,4}:[0-9a-f]{1,4}$/i.test(host)
    ) {
      throw new UnsafeOutboundUrlError('Invalid outbound URL: loopback, link-local, unique-local, and IPv4-mapped IPv6 addresses are blocked')
    }
    return parsed
  }

  // IPv4 checks
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const octets = host.split('.').map(Number)
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      throw new UnsafeOutboundUrlError('Invalid outbound URL: malformed IPv4 address')
    }
    const [a, b] = octets
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      throw new UnsafeOutboundUrlError('Invalid outbound URL: private, loopback, link-local, metadata, and CGNAT IPv4 ranges are blocked')
    }
  }

  return parsed
}
