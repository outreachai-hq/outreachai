import { NextResponse } from 'next/server'
import { ENGINEERING_POSTS } from '@/lib/engineeringBlog'

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export async function GET() {
  const itemsXml = ENGINEERING_POSTS.map((post) => {
    const url = `https://outreachai.in/blog/${post.slug}`
    const pubDate = new Date(post.publishedAt).toUTCString()
    return `    <item>
      <title>${escapeXml(post.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <pubDate>${pubDate}</pubDate>
      <category>${escapeXml(post.category)}</category>
      <description>${escapeXml(post.subtitle)}</description>
    </item>`
  }).join('\n')

  const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>OutreachAI Engineering &amp; Architecture Blog</title>
    <link>https://outreachai.in/blog</link>
    <description>Distributed systems, AI agent state machines, native WhatsApp WebSockets, and open-source PostgreSQL architecture from OutreachAI.</description>
    <language>en-us</language>
    <atom:link href="https://outreachai.in/blog/rss.xml" rel="self" type="application/rss+xml"/>
${itemsXml}
  </channel>
</rss>`

  return new NextResponse(rss, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
    },
  })
}
