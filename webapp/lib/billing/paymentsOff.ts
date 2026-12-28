import { NextResponse } from 'next/server'

/** PAYMENTS OFF: what every payment route answers while the product is free. */
export function paymentsOffResponse() {
  return NextResponse.json(
    { error: 'Payments are turned off. Everything is free right now.', paymentsOff: true },
    { status: 503 },
  )
}
