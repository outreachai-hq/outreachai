import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Booked × Stripe — 2-Minute Judge Demo Video | Pay Only for Verified Outcomes',
  description:
    'Watch the 2-minute live walkthrough of Booked: an autonomous AI sales agent governed end-to-end by 20 Stripe Billing, Entitlements, Contact PII Escrow & Agentic Commerce APIs.',
  openGraph: {
    title: 'Booked × Stripe — 2-Minute Live Judge Walkthrough',
    description:
      'Zero seat fees. Prepaid Stripe Credit Grants, 4 Graduated Outcome Meters, Contact PII Escrow, Multi-Currency Embedded Checkout, Spend Caps & 23 MCP Tools.',
    type: 'video.other',
    images: ['/screenshots/01-booked-command-center.png'],
    videos: [
      {
        url: '/demo/booked-hackathon-demo.mp4',
        width: 1920,
        height: 1080,
        type: 'video/mp4',
      },
    ],
  },
}

export default function DemoVideoLayout({ children }: { children: React.ReactNode }) {
  return children
}
