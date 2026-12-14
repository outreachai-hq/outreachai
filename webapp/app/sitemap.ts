import type { MetadataRoute } from 'next'
import { ENGINEERING_POSTS } from '@/lib/engineeringBlog'

const BASE = 'https://outreachai.in'

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date()

  const blogEntries: MetadataRoute.Sitemap = [
    { url: `${BASE}/blog`, lastModified: now, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${BASE}/blog/rss.xml`, lastModified: now, changeFrequency: 'weekly', priority: 0.7 },
    ...ENGINEERING_POSTS.map((post) => ({
      url: `${BASE}/blog/${post.slug}`,
      lastModified: now,
      changeFrequency: 'monthly' as const,
      priority: 0.9,
    })),
  ]

  const staticPages: MetadataRoute.Sitemap = [
    // Core marketing & acquisition pages
    { url: BASE,                         lastModified: now, changeFrequency: 'weekly',  priority: 1.0 },
    { url: `${BASE}/features`,           lastModified: now, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${BASE}/download-extension`, lastModified: now, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${BASE}/signup`,             lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/login`,              lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/share`,              lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/about`,              lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${BASE}/changelog`,          lastModified: now, changeFrequency: 'weekly',  priority: 0.8 },

    // AI / GEO / AEO machine-readable & context endpoints
    { url: `${BASE}/ai-context`,         lastModified: now, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${BASE}/llms.txt`,           lastModified: now, changeFrequency: 'weekly',  priority: 0.8 },
    { url: `${BASE}/llms-full.txt`,      lastModified: now, changeFrequency: 'weekly',  priority: 0.8 },

    // Comparison pages — high intent for SEO & Answer Engines
    { url: `${BASE}/vs/lemlist`,         lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/vs/hubspot`,         lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/vs/instantly`,       lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/vs/apollo`,          lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/vs/saleshandy`,      lastModified: now, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${BASE}/vs/webengage`,       lastModified: now, changeFrequency: 'monthly', priority: 0.8 },

    // Legal pages
    { url: `${BASE}/privacy`,            lastModified: now, changeFrequency: 'yearly',  priority: 0.3 },
    { url: `${BASE}/terms`,              lastModified: now, changeFrequency: 'yearly',  priority: 0.3 },
  ]

  return [...staticPages, ...blogEntries]
}
