import type { Metadata } from 'next'

export const SITE_URL = 'https://outreachai.in'
export const SITE_NAME = 'OutreachAI'
export const DEFAULT_OG_IMAGE = '/og-image.png'

export const DEFAULT_GEO_AEO_META: Record<string, string> = {
  'geo.region': 'IN',
  'geo.placename': 'Bengaluru, India',
  'geo.position': '12.9716;77.5946',
  ICBM: '12.9716, 77.5946',
  distribution: 'global',
  coverage: 'Worldwide',
  'llms-txt': `${SITE_URL}/llms.txt`,
  'llms-full-txt': `${SITE_URL}/llms-full.txt`,
}

function normalizePath(path: string): string {
  if (!path || path === '/') return '/'
  return path.startsWith('/') ? path : `/${path}`
}

export function absoluteUrl(path: string): string {
  const normalized = normalizePath(path)
  return normalized === '/' ? SITE_URL : `${SITE_URL}${normalized}`
}

export type OgType = 'website' | 'article' | 'profile'

export interface PageMetadataInput {
  title: string
  description: string
  path: string
  keywords?: string[]
  ogType?: OgType
  ogImage?: string
  noIndex?: boolean
}

export function buildPageMetadata({
  title,
  description,
  path,
  keywords,
  ogType = 'website',
  ogImage = DEFAULT_OG_IMAGE,
  noIndex = false,
}: PageMetadataInput): Metadata {
  const canonicalPath = normalizePath(path)
  const pageUrl = absoluteUrl(canonicalPath)
  const imageUrl = ogImage.startsWith('http') ? ogImage : absoluteUrl(ogImage)

  return {
    title,
    description,
    ...(keywords && keywords.length > 0 ? { keywords } : {}),
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: ogType,
      locale: 'en_US',
      url: pageUrl,
      siteName: SITE_NAME,
      title,
      description,
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [imageUrl],
    },
    ...(noIndex
      ? { robots: { index: false, follow: false } }
      : {
          robots: {
            index: true,
            follow: true,
            googleBot: {
              index: true,
              follow: true,
              'max-snippet': -1,
              'max-image-preview': 'large',
              'max-video-preview': -1,
            },
          },
        }),
    other: {
      ...DEFAULT_GEO_AEO_META,
    },
  }
}

export interface BreadcrumbItem {
  name: string
  path: string
}

export function buildBreadcrumbJsonLd(items: BreadcrumbItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  }
}

export interface FaqItem {
  question: string
  answer: string
}

export function buildFaqJsonLd(faqs: FaqItem[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  }
}

export interface HowToStep {
  name: string
  text: string
  url?: string
}

export interface HowToJsonLdInput {
  name: string
  description: string
  steps: HowToStep[]
  totalTime?: string
}

export function buildHowToJsonLd({
  name,
  description,
  steps,
  totalTime,
}: HowToJsonLdInput) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    description,
    ...(totalTime ? { totalTime } : {}),
    step: steps.map((step, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: step.name,
      text: step.text,
      ...(step.url ? { url: step.url.startsWith('http') ? step.url : absoluteUrl(step.url) } : {}),
    })),
  }
}

export interface ComparisonJsonLdInput {
  competitor: string
  path: string
  summary: string
  faqs: FaqItem[]
  competitorUrl?: string
}

export function buildComparisonJsonLd({
  competitor,
  path,
  summary,
  faqs,
  competitorUrl,
}: ComparisonJsonLdInput) {
  const pageUrl = absoluteUrl(path)
  const competitorEntity: Record<string, unknown> = {
    '@type': 'SoftwareApplication',
    name: competitor,
    applicationCategory: 'BusinessApplication',
    ...(competitorUrl ? { url: competitorUrl } : {}),
  }

  const graph: Record<string, unknown>[] = [
    {
      '@type': 'WebPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: `${SITE_NAME} vs ${competitor}`,
      description: summary,
      inLanguage: 'en',
      isPartOf: { '@id': `${SITE_URL}/#website` },
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      about: [{ '@id': `${SITE_URL}/#app` }, competitorEntity],
      mentions: [
        {
          '@type': 'SoftwareApplication',
          '@id': `${SITE_URL}/#app`,
          name: SITE_NAME,
          url: SITE_URL,
        },
        competitorEntity,
      ],
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${pageUrl}#breadcrumb`,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: SITE_URL,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: `${SITE_NAME} vs ${competitor}`,
          item: pageUrl,
        },
      ],
    },
  ]

  if (faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${pageUrl}#faq`,
      mainEntity: faqs.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: answer,
        },
      })),
    })
  }

  return {
    '@context': 'https://schema.org',
    '@graph': graph,
  }
}
