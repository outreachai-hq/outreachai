export function unsubscribeUrl(trackingId: string, appUrl: string): string {
  return `${appUrl}/api/email/unsubscribe?id=${encodeURIComponent(trackingId)}`
}

/** Plain text → HTML with click-tracked links and an open pixel. */
export function buildTrackedHtml(
  text: string,
  trackingId: string,
  appUrl: string,
  opts: { unsubscribeLink?: boolean } = {},
): string {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  const linked = escaped.replace(
    /(https?:\/\/[^\s<>"]+)/g,
    (url) => `<a href="${appUrl}/api/email/track/click?id=${trackingId}&url=${encodeURIComponent(url)}">${url}</a>`
  )
  const withBr = linked.replace(/\n/g, '<br>\n')
  const footer = opts.unsubscribeLink
    ? `<p style="margin-top:24px;font-size:12px;color:#888"><a href="${unsubscribeUrl(trackingId, appUrl)}" style="color:#888">Unsubscribe</a></p>`
    : ''
  const pixel = `<img src="${appUrl}/api/email/track/open?id=${trackingId}" width="1" height="1" style="display:none" alt="" />`
  return `<!DOCTYPE html><html><body style="font-family:sans-serif;font-size:14px;line-height:1.6">${withBr}${footer}${pixel}</body></html>`
}
