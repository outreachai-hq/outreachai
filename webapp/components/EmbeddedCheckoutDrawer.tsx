// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
export {}

// ===== ORIGINAL PAYMENT CODE =====
// 'use client'

// import { useEffect, useRef, useState } from 'react'
// import { loadStripe, type StripeEmbeddedCheckout } from '@stripe/stripe-js'
// import { Loader2, ShieldCheck, X } from 'lucide-react'

// interface EmbeddedCheckoutDrawerProps {
//   open: boolean
//   publishableKey: string
//   clientSecret: string | null
//   sessionId: string | null
//   title: string
//   onClose: () => void
//   onCompleted: (sessionId: string) => void
// }

// export function EmbeddedCheckoutDrawer({
//   open,
//   publishableKey,
//   clientSecret,
//   sessionId,
//   title,
//   onClose,
//   onCompleted,
// }: EmbeddedCheckoutDrawerProps) {
//   const containerRef = useRef<HTMLDivElement | null>(null)
//   const checkoutRef = useRef<StripeEmbeddedCheckout | null>(null)
//   const [mounting, setMounting] = useState(true)
//   const [mountError, setMountError] = useState<string | null>(null)

//   useEffect(() => {
//     if (!open || !clientSecret || !publishableKey) return
//     let canceled = false
//     setMounting(true)
//     setMountError(null)

//     async function mountCheckout() {
//       try {
//         const stripe = await loadStripe(publishableKey)
//         if (!stripe || canceled) return
//         const embedded = await stripe.createEmbeddedCheckoutPage({
//           clientSecret: clientSecret!,
//           onComplete: () => {
//             if (sessionId) {
//               onCompleted(sessionId)
//             }
//           },
//         })
//         if (canceled) {
//           embedded.destroy()
//           return
//         }
//         checkoutRef.current = embedded
//         if (containerRef.current) {
//           embedded.mount(containerRef.current)
//         }
//         setMounting(false)
//       } catch (err) {
//         if (!canceled) {
//           setMountError(
//             err instanceof Error ? err.message : 'Failed to initialize Embedded Stripe Checkout',
//           )
//           setMounting(false)
//         }
//       }
//     }

//     void mountCheckout()

//     return () => {
//       canceled = true
//       if (checkoutRef.current) {
//         try {
//           checkoutRef.current.destroy()
//         } catch {
//           // ignore
//         }
//         checkoutRef.current = null
//       }
//     }
//   }, [open, clientSecret, publishableKey, sessionId, onCompleted])

//   if (!open) return null

//   return (
//     <div
//       role="dialog"
//       aria-modal="true"
//       aria-label={title}
//       className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs"
//     >
//       <div className="relative w-full max-w-xl bg-white dark:bg-gray-950 h-full shadow-2xl border-l border-gray-200 dark:border-gray-800 flex flex-col">
//         <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-800">
//           <div>
//             <h3 className="text-sm font-bold text-gray-900 dark:text-white">{title}</h3>
//             <p className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
//               <ShieldCheck className="w-3.5 h-3.5" />
//               Stripe Embedded Checkout · Adaptive Pricing &amp; Tax ID Ready
//             </p>
//           </div>
//           <button
//             type="button"
//             onClick={onClose}
//             className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800"
//           >
//             <X className="w-4 h-4" />
//           </button>
//         </div>

//         <div className="flex-1 overflow-y-auto p-4">
//           {mounting && !mountError && (
//             <div className="flex items-center justify-center gap-2 py-16 text-xs text-gray-500">
//               <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
//               Loading Stripe Embedded Checkout…
//             </div>
//           )}
//           {mountError && (
//             <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
//               {mountError}
//             </div>
//           )}
//           <div ref={containerRef} id="stripe-embedded-checkout-mount" />
//         </div>
//       </div>
//     </div>
//   )
// }
