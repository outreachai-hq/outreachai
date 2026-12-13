import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Booked × Stripe — Pay Only for Verified Sales Outcomes',
  description:
    'Autonomous AI sales agent governed by 18 live Stripe Billing, Entitlements & Agentic Commerce APIs: graduated outcome meters, prepaid credit grants, embedded checkout, off-session auto-recharge, and closed-loop deal payment links.',
  openGraph: {
    title: 'Booked × Stripe — The AI Sales Agent You Pay Only for Verified Results',
    description:
      'Outcome-based AI sales agent powered by Stripe Billing Meters, Prepaid Credit Grants, Entitlements, Adaptive Pricing, Test Clocks & Agentic Payment Links.',
    type: 'website',
  },
}

export default function PitchLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
