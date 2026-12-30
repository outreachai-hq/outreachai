import { track } from '@/lib/analytics'

/**
 * Browser-side: downloads a lead list as CSV via /api/lead-lists/:id/export.
 * Throws with a readable message when the server refuses, so callers can toast it.
 */
export async function downloadLeadListCsv(listId: string): Promise<void> {
  const res = await fetch(`/api/lead-lists/${encodeURIComponent(listId)}/export`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `Download failed (${res.status})`)
  }

  const disposition = res.headers.get('Content-Disposition') ?? ''
  const match = /filename="([^"]+)"/.exec(disposition)
  const fileName = match?.[1] ?? 'leads.csv'

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  void track('Lead List Downloaded')
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
