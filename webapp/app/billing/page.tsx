// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
import Link from 'next/link'
import AppShell from '@/components/AppShell'

export default function BillingPage() {
  return (
    <AppShell>
      <div className="p-4 sm:p-6 md:p-8 max-w-3xl mx-auto space-y-3">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">Everything is free right now</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">
          You don&apos;t need credits or a card. All features are open to use.
        </p>
        <Link href="/booked" className="inline-block text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline">
          Go to Automate Agent
        </Link>
      </div>
    </AppShell>
  )
}

// ===== ORIGINAL PAYMENT CODE =====
// 'use client'

// import { useEffect } from 'react'
// import Link from 'next/link'
// import { useSession } from 'next-auth/react'
// import { useRouter } from 'next/navigation'
// import { CreditCard, Sparkles } from 'lucide-react'
// import AppShell from '@/components/AppShell'
// import { BillingCreditsSection } from '@/components/BillingCreditsSection'

// export default function BillingPage() {
//   const { status } = useSession()
//   const router = useRouter()

//   useEffect(() => {
//     if (status === 'unauthenticated') {
//       router.replace('/login')
//     }
//   }, [status, router])

//   if (status === 'unauthenticated') return null

//   return (
//     <AppShell>
//       <div className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto space-y-6">
//         <div className="flex flex-wrap items-start justify-between gap-3">
//           <div>
//             <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2.5">
//               <CreditCard className="w-6 h-6 text-blue-600" />
//               Plans &amp; Billing
//             </h1>
//             <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1">
//               Simple outcome-based credits powered by Stripe — top up in one click and pay only when AI finds leads, gets replies, or books meetings.
//             </p>
//           </div>
//           <Link
//             href="/stripe-demo"
//             className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs transition"
//           >
//             <Sparkles className="w-3.5 h-3.5" />
//             All-in-One Live Demo Hub →
//           </Link>
//         </div>

//         <BillingCreditsSection returnPath="/billing" />
//       </div>
//     </AppShell>
//   )
// }
