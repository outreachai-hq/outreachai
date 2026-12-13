'use client'

import { useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { CreditCard } from 'lucide-react'
import AppShell from '@/components/AppShell'
import { BillingCreditsSection } from '@/components/BillingCreditsSection'

export default function BillingPage() {
  const { status } = useSession()
  const router = useRouter()

  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/login')
    }
  }, [status, router])

  if (status === 'unauthenticated') return null

  return (
    <AppShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2.5">
            <CreditCard className="w-6 h-6 text-blue-600" />
            Plans &amp; Billing
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">
            Simple outcome-based credits powered by Stripe — top up in one click and pay only when AI finds leads, gets replies, or books meetings.
          </p>
        </div>

        <BillingCreditsSection returnPath="/billing" />
      </div>
    </AppShell>
  )
}
