import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'OutreachAI — AI LinkedIn & Cold Email Outreach',
    short_name: 'OutreachAI',
    description:
      'Free all-in-one B2B sales outreach platform combining LinkedIn automation, cold email sequences, CRM pipeline, workflow automation, and BYOK AI personalization.',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0A66C2',
    icons: [
      {
        src: '/extension-icon-128.png',
        sizes: '128x128',
        type: 'image/png',
      },
    ],
  }
}
