/**
 * Waits for `promise`, but gives up after `ms` and returns `fallback` instead.
 *
 * Server requests on Vercel are killed at 60 s. A single slow outside call (a web
 * search, an email-address check, an AI draft, a slow mail server) must not be able
 * to use up that whole budget, so each one is capped. The slow call itself keeps
 * running in the background; its late result is simply ignored.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
