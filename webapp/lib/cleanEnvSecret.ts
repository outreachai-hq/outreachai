/**
 * Strips accidental whitespace, trailing newlines (`echo ... | vercel env add`),
 * and surrounding quotes from environment secrets so OAuth token exchanges and
 * JWE cookie encryption never fail with `Configuration`.
 */
export function cleanEnvSecret(raw: string | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}
