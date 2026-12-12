import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import AppShell from '@/components/AppShell'

export const metadata: Metadata = {
  title: 'Chrome Extension — LinkedIn Outreach & AI Personalization',
  description: 'Install the free OutreachAI for LinkedIn Chrome extension (Manifest V3). Capture LinkedIn leads in one click, generate AI-personalised openers, and auto-sync replies to your CRM.',
  keywords: ['outreachai chrome extension', 'linkedin chrome extension', 'linkedin lead capture', 'ai linkedin outreach extension'],
  alternates: { canonical: '/download-extension' },
  openGraph: {
    type: 'website',
    url: 'https://outreachai.in/download-extension',
    siteName: 'OutreachAI',
    title: 'OutreachAI Chrome Extension for LinkedIn',
    description: 'Capture LinkedIn prospects in one click, generate AI-personalised openers, and auto-sync contacts to your OutreachAI CRM.',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'OutreachAI Chrome Extension' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OutreachAI Chrome Extension for LinkedIn',
    description: 'Install the free OutreachAI for LinkedIn Chrome extension for one-click lead capture and AI openers.',
    images: ['/og-image.png'],
  },
}

export default async function DownloadExtensionLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect('/login')
  return <AppShell>{children}</AppShell>
}
