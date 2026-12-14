import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { promises as dns } from 'dns'

const DKIM_SELECTORS = [
  'google',
  'default',
  'selector1',
  'selector2',
  'k1',
  's1',
  'resend',
  'mail',
  'dkim',
]

function withTimeout<T>(promise: Promise<T>, ms = 2500): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DNS timeout')), ms)
    promise
      .then((v) => {
        clearTimeout(timer)
        resolve(v)
      })
      .catch((e) => {
        clearTimeout(timer)
        reject(e)
      })
  })
}

export function sanitizeDomain(raw: string | null | undefined): string | null {
  if (!raw) return null
  let d = raw.trim().toLowerCase()
  d = d.replace(/^https?:\/\//, '')
  if (d.includes('@')) d = d.split('@').pop() ?? ''
  d = d.split('/')[0]?.split('?')[0]?.split('#')[0]?.split(':')[0]?.replace(/\.$/, '') ?? ''
  if (!d || d.length > 253) return null
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d)) {
    return null
  }
  return d
}

async function probeDkim(domain: string): Promise<{ dkim: boolean; dkimSelector: string | null }> {
  try {
    const matchedSelector = await Promise.any(
      DKIM_SELECTORS.map(async (sel) => {
        const fqdn = `${sel}._domainkey.${domain}`
        // Check TXT record first
        try {
          const txt = await withTimeout(dns.resolveTxt(fqdn), 2000)
          const joined = txt.map((chunks) => chunks.join(''))
          if (joined.some((r) => /v=DKIM1|k=rsa|k=ed25519|\bp=[A-Za-z0-9+/]{16,}/i.test(r))) {
            return sel
          }
        } catch {
          // Fall through to CNAME delegation check (used by SendGrid s1, Microsoft selector1, Mailchimp k1, SES)
        }
        const cnames = await withTimeout(dns.resolveCname(fqdn), 2000)
        if (Array.isArray(cnames) && cnames.length > 0 && cnames[0].includes('.')) {
          return sel
        }
        throw new Error('Not found')
      })
    )
    return { dkim: true, dkimSelector: matchedSelector }
  } catch {
    return { dkim: false, dkimSelector: null }
  }
}

async function checkDomain(domain: string) {
  let spf = false
  let spfRecord: string | null = null
  let dmarc = false
  let dmarcRecord: string | null = null
  let mx = false
  let mxRecords: string[] = []

  const [spfTask, dmarcTask, mxTask, dkimTask] = await Promise.allSettled([
    (async () => {
      try {
        const txtRecords = await withTimeout(dns.resolveTxt(domain), 2500)
        const joined = txtRecords.map((chunks) => chunks.join(''))
        const hit = joined.find((r) => /^v=spf1\b/i.test(r.trim()))
        if (hit) {
          spf = true
          spfRecord = hit
          return
        }
      } catch {}
      // Also check Return-Path subdomain `send.<domain>` (used by Resend / SES custom mail-from)
      try {
        const sendTxt = await withTimeout(dns.resolveTxt(`send.${domain}`), 2000)
        const joined = sendTxt.map((chunks) => chunks.join(''))
        const hit = joined.find((r) => /^v=spf1\b/i.test(r.trim()))
        if (hit) {
          spf = true
          spfRecord = `${hit} (send.${domain})`
        }
      } catch {}
    })(),
    (async () => {
      try {
        const dmarcTxt = await withTimeout(dns.resolveTxt(`_dmarc.${domain}`), 2500)
        const joined = dmarcTxt.map((chunks) => chunks.join(''))
        const hit = joined.find((r) => /^v=DMARC1\b/i.test(r.trim()))
        if (hit) {
          dmarc = true
          dmarcRecord = hit
        }
      } catch {}
    })(),
    (async () => {
      try {
        const records = await withTimeout(dns.resolveMx(domain), 2500)
        if (Array.isArray(records) && records.length > 0) {
          mx = true
          mxRecords = [...records]
            .sort((a, b) => a.priority - b.priority)
            .slice(0, 5)
            .map((r) => r.exchange)
        }
      } catch {}
    })(),
    probeDkim(domain),
  ])

  void spfTask
  void dmarcTask
  void mxTask
  const dkimRes = dkimTask.status === 'fulfilled' ? dkimTask.value : { dkim: false, dkimSelector: null }

  const score =
    (spf ? 30 : 0) +
    (dkimRes.dkim ? 30 : 0) +
    (dmarc ? 25 : 0) +
    (mx ? 15 : 0)

  return {
    spf,
    dkim: dkimRes.dkim,
    dmarc,
    mx,
    dkimSelector: dkimRes.dkimSelector,
    spfRecord,
    dmarcRecord,
    mxRecords,
    score,
  }
}

export async function GET(req?: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = session.user.id

  const rawDomainParam = req ? new URL(req.url).searchParams.get('domain') : null
  let checkedDomain: ({ domain: string } & Awaited<ReturnType<typeof checkDomain>>) | null = null

  if (rawDomainParam !== null && rawDomainParam.trim() !== '') {
    const cleanDomain = sanitizeDomain(rawDomainParam)
    if (!cleanDomain) {
      return NextResponse.json({ error: 'Invalid domain hostname' }, { status: 400 })
    }
    const check = await checkDomain(cleanDomain)
    checkedDomain = { domain: cleanDomain, ...check }
  }

  const [emailAccounts, warmupAccounts] = await Promise.all([
    prisma.emailAccount.findMany({
      where: { userId },
    }),
    prisma.warmupAccount?.findMany
      ? prisma.warmupAccount.findMany({ where: { userId } }).catch(() => [])
      : Promise.resolve([]),
  ])

  const warmupByAccountId = new Map(
    (Array.isArray(warmupAccounts) ? warmupAccounts : []).map((w) => [w.emailAccountId, w])
  )

  // Deduplicate domains across emailAccounts so duplicate domains never cause React key collisions
  const domainGroupMap = new Map<
    string,
    {
      domain: string
      emails: string[]
      dailyLimit: number
      warmupDay?: number
    }
  >()

  for (const account of emailAccounts) {
    const rawPart = account.email.split('@')[1] ?? ''
    const clean = sanitizeDomain(rawPart) ?? rawPart.trim().toLowerCase()
    if (!clean) continue

    const warmup = warmupByAccountId.get(account.id)
    const acctLimit = typeof account.dailyLimit === 'number' ? account.dailyLimit : 50
    const existing = domainGroupMap.get(clean)
    if (existing) {
      if (!existing.emails.includes(account.email)) existing.emails.push(account.email)
      existing.dailyLimit += acctLimit
      if (warmup && (existing.warmupDay === undefined || warmup.currentDay > existing.warmupDay)) {
        existing.warmupDay = warmup.currentDay
      }
    } else {
      domainGroupMap.set(clean, {
        domain: clean,
        emails: [account.email],
        dailyLimit: acctLimit,
        ...(warmup ? { warmupDay: warmup.currentDay } : {}),
      })
    }
  }

  const domains = await Promise.all(
    Array.from(domainGroupMap.values()).map(async (group) => {
      const check =
        checkedDomain && checkedDomain.domain === group.domain
          ? checkedDomain
          : await checkDomain(group.domain)
      return {
        domain: group.domain,
        email:
          group.emails.length > 1
            ? `${group.emails[0]} (+${group.emails.length - 1} more)`
            : group.emails[0],
        emails: group.emails,
        spf: check.spf,
        dkim: check.dkim,
        dmarc: check.dmarc,
        mx: check.mx,
        dkimSelector: check.dkimSelector,
        score: check.score,
        dailyLimit: group.dailyLimit,
        ...(group.warmupDay !== undefined ? { warmupDay: group.warmupDay } : {}),
      }
    })
  )

  const overallScore =
    domains.length > 0
      ? Math.round(domains.reduce((sum, d) => sum + d.score, 0) / domains.length)
      : checkedDomain?.score ?? 0

  const alerts: Array<{ type: 'warning' | 'error' | 'success'; message: string }> = []
  for (const d of domains) {
    if (!d.spf) alerts.push({ type: 'error', message: `${d.domain}: Missing SPF record — emails may be rejected` })
    if (!d.dkim) alerts.push({ type: 'warning', message: `${d.domain}: No common DKIM selector detected — verify DKIM signing` })
    if (!d.dmarc) alerts.push({ type: 'warning', message: `${d.domain}: Missing DMARC record — less deliverability protection` })
    if (d.score >= 80) alerts.push({ type: 'success', message: `${d.domain}: Domain health looks good` })
  }

  if (emailAccounts.length === 0) {
    alerts.push({ type: 'warning', message: 'No email accounts connected. Add one in Settings.' })
  }

  // Compute real sending metrics from EmailMessage
  const [totalSent, openedCount, repliedCount, bouncedCount] = await Promise.all([
    prisma.emailMessage?.count
      ? prisma.emailMessage.count({ where: { userId } }).catch(() => 0)
      : Promise.resolve(0),
    prisma.emailMessage?.count
      ? prisma.emailMessage
          .count({
            where: {
              userId,
              OR: [{ openedAt: { not: null } }, { status: { in: ['opened', 'replied'] } }],
            },
          })
          .catch(() => 0)
      : Promise.resolve(0),
    prisma.emailMessage?.count
      ? prisma.emailMessage
          .count({
            where: {
              userId,
              OR: [{ repliedAt: { not: null } }, { status: 'replied' }],
            },
          })
          .catch(() => 0)
      : Promise.resolve(0),
    prisma.emailMessage?.count
      ? prisma.emailMessage.count({ where: { userId, status: 'bounced' } }).catch(() => 0)
      : Promise.resolve(0),
  ])

  const sentTotal = typeof totalSent === 'number' ? totalSent : 0
  const open_rate = sentTotal > 0 ? Math.round(((openedCount || 0) / sentTotal) * 1000) / 10 : 0
  const bounce_rate = sentTotal > 0 ? Math.round(((bouncedCount || 0) / sentTotal) * 1000) / 10 : 0
  const reply_rate = sentTotal > 0 ? Math.round(((repliedCount || 0) / sentTotal) * 1000) / 10 : 0

  // Evaluate active DeliverabilityAlert rules against real metrics (rate-based alerts ONLY fire when totalSent > 0)
  const delivAlerts = prisma.deliverabilityAlert?.findMany
    ? await prisma.deliverabilityAlert
        .findMany({ where: { userId, active: true } })
        .catch(() => [])
    : []

  const triggered = (Array.isArray(delivAlerts) ? delivAlerts : [])
    .filter((a) => {
      if (a.metric === 'score') {
        if (domains.length === 0) return false
        return a.condition === 'above' ? overallScore > a.threshold : overallScore < a.threshold
      }
      if (sentTotal <= 0) return false
      const metricValue =
        a.metric === 'open_rate'
          ? open_rate
          : a.metric === 'bounce_rate'
            ? bounce_rate
            : a.metric === 'reply_rate'
              ? reply_rate
              : null
      if (metricValue === null) return false
      return a.condition === 'above' ? metricValue > a.threshold : metricValue < a.threshold
    })
    .map((a) => ({
      metric: a.metric,
      condition: a.condition,
      threshold: a.threshold,
      message: `Alert: ${a.metric.replace('_', ' ')} is ${a.condition} your threshold of ${a.threshold}${a.metric === 'score' ? '/100' : '%'}`,
    }))

  return NextResponse.json({
    domains,
    checkedDomain,
    alerts: [...alerts, ...triggered.map((t) => ({ type: 'warning' as const, message: t.message }))],
    overallScore,
    triggeredAlerts: triggered,
    metrics: {
      totalSent: sentTotal,
      open_rate,
      bounce_rate,
      reply_rate,
    },
  })
}
