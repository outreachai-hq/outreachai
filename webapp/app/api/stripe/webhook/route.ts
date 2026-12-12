import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import * as Sentry from '@sentry/nextjs'
import { prisma } from '@/lib/prisma'
import {
  ensureCustomer,
  ensureMeteredSubscription,
  getStripe,
  grantTopUpCredits,
  isStripeConfigured,
  recordTopUpFromCheckout,
} from '@/lib/billing'

function extractCustomerId(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined,
): string | null {
  if (!customer) return null
  return typeof customer === 'string' ? customer : customer.id
}

async function findUserByStripeCustomer(customerId: string) {
  return prisma.user.findFirst({
    where: { stripeCustomerId: customerId },
    select: { id: true },
  })
}

async function pauseUserAgents(userId: string) {
  await prisma.bookedAgent.updateMany({
    where: { userId, status: { in: ['running', 'idle'] } },
    data: { status: 'paused' },
  })
}

export async function POST(req: NextRequest) {
  if (!isStripeConfigured() || !process.env.STRIPE_WEBHOOK_SECRET) {
    return NextResponse.json({ error: 'Stripe webhook is not configured' }, { status: 503 })
  }

  const sig = req.headers.get('stripe-signature')
  if (!sig) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 })
  }

  const rawBody = await req.text()
  const stripe = getStripe()

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, process.env.STRIPE_WEBHOOK_SECRET)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid signature'
    return NextResponse.json({ error: `Webhook signature verification failed: ${msg}` }, { status: 400 })
  }

  // Deduplicate webhook deliveries via StripeEvent primary key.
  try {
    await prisma.stripeEvent.create({
      data: { id: event.id, type: event.type },
    })
  } catch (err) {
    if ((err as { code?: string })?.code === 'P2002') {
      return NextResponse.json({ received: true, duplicate: true })
    }
    throw err
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session
        if (session.payment_status !== 'paid') break

        const meta = session.metadata ?? {}
        if (meta.kind !== 'booked_credit_topup' || !meta.userId) break

        const amountCents =
          typeof session.amount_total === 'number' && session.amount_total > 0
            ? session.amount_total
            : Number(meta.packCents || 0)

        if (!Number.isInteger(amountCents) || amountCents <= 0) break

        const customerId =
          extractCustomerId(session.customer) ?? (await ensureCustomer(meta.userId))

        let grantId: string | null = null
        try {
          await ensureMeteredSubscription(meta.userId)
          const grant = await grantTopUpCredits({
            customerId,
            sessionId: session.id,
            amountCents,
            userId: meta.userId,
          })
          grantId = grant?.id ?? null
        } catch (grantErr) {
          console.warn('[stripe/webhook] non-fatal credit grant sync:', grantErr)
        }

        await recordTopUpFromCheckout({
          userId: meta.userId,
          sessionId: session.id,
          amountCents,
          creditGrantId: grantId,
        })

        const nextPlan = amountCents >= 25000 ? 'scale' : amountCents >= 10000 ? 'growth' : 'pro'
        await prisma.user
          .update({
            where: { id: meta.userId },
            data: { plan: nextPlan, bookedEnabled: true },
          })
          .catch(() => {})
        break
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice
        const customerId = extractCustomerId(invoice.customer)
        if (!customerId) break
        const user = await findUserByStripeCustomer(customerId)
        if (user) await pauseUserAgents(user.id)
        break
      }

      case 'customer.subscription.deleted': {
        const sub = event.data.object as Stripe.Subscription
        const customerId = extractCustomerId(sub.customer)
        if (!customerId) break
        const user = await findUserByStripeCustomer(customerId)
        if (user) {
          await prisma.user.update({
            where: { id: user.id },
            data: { stripeSubscriptionId: null },
          })
          await pauseUserAgents(user.id)
        }
        break
      }

      case 'billing.alert.triggered': {
        const alertObj = event.data.object as unknown as { customer?: string }
        const customerId = alertObj?.customer
        if (customerId) {
          const user = await findUserByStripeCustomer(customerId)
          if (user) {
            await prisma.user.update({
              where: { id: user.id },
              data: { lowBalanceWarnedAt: new Date() },
            })
          }
        }
        break
      }

      default:
        break
    }
  } catch (err) {
    // Roll back the deduplication record on transient failure so Stripe retries cleanly.
    await prisma.stripeEvent.delete({ where: { id: event.id } }).catch(() => {})
    console.error(`[stripe/webhook] Handler failed for ${event.type}:`, err)
    Sentry.captureException(err)
    return NextResponse.json({ error: 'Webhook handler error' }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
