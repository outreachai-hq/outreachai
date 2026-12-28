// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
console.log('Skipped: payments are turned off.')

export {}

// ===== ORIGINAL PAYMENT CODE =====
// /**
//  * Phase 1 Real PostgreSQL Integration Test (NO mocks).
//  * Verifies "Done when" concurrency, idempotency, and ledger reconciliation
//  * directly against PostgreSQL:
//  *   1. $0.04 balance + 10 parallel chargeOutcome -> 0 charges, balance stays 4 cents
//  *   2. $0.10 balance + 10 parallel chargeOutcome -> 2 charges ($0.10), balance=0 (never negative)
//  *   3. Same (agentRunId, type) x 10 parallel -> 1 debit only (P2002 rolls back duplicates)
//  *   4. Duplicate checkoutSessionId top-up x 2 parallel -> credited once + resumes out_of_credits agent
//  *   5. Parallel refundOutcome x 2 -> refunded once + reconcileAllBalances() reports 0 mismatches
//  *
//  * Usage (from webapp/ with DATABASE_URL set):
//  *   npx ts-node scripts/test-phase1-billing-pg.ts
//  */

// import assert from 'node:assert/strict'
// import { prisma } from '../lib/prisma'
// import {
//   chargeOutcome,
//   reconcileAllBalances,
//   recordTopUpFromCheckout,
//   refundOutcome,
// } from '../lib/billing'

// async function main() {
//   const email = `phase1-pg-test-${Date.now()}@example.com`
//   const user = await prisma.user.create({
//     data: { email, name: 'Phase 1 PG Test', creditBalanceCents: 4 },
//   })

//   try {
//     const list = await prisma.leadList.create({
//       data: { userId: user.id, name: 'Test List' },
//     })
//     const agent = await prisma.bookedAgent.create({
//       data: {
//         userId: user.id,
//         name: 'Test Agent',
//         targetRole: 'CTO',
//         targetRegion: 'India',
//         status: 'out_of_credits',
//       },
//     })

//     const leads = await Promise.all(
//       Array.from({ length: 20 }, (_, i) =>
//         prisma.lead.create({
//           data: { leadListId: list.id, firstName: `Lead${i}`, status: 'pending' },
//         }),
//       ),
//     )

//     const runs = await Promise.all(
//       leads.map((lead) =>
//         prisma.agentRun.create({
//           data: { agentId: agent.id, leadId: lead.id, currentStep: 'research' },
//         }),
//       ),
//     )

//     // 1. $0.04 balance + 10 parallel chargeOutcome ($0.05 each) -> 0 charged, balance stays 4
//     const res4 = await Promise.all(
//       runs.slice(0, 10).map((r) => chargeOutcome(user.id, r.id, 'lead_researched')),
//     )
//     assert.equal(res4.filter((r) => r.ok).length, 0, 'Expected 0 charges on $0.04 balance')
//     const uAfter4 = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
//     assert.equal(uAfter4.creditBalanceCents, 4, 'Balance must stay 4 cents')
//     console.log('PASS 1: $0.04 balance + 10 parallel charges -> 0 debits, balance=4c')

//     // 2. $0.10 balance + 10 parallel chargeOutcome ($0.05 each) -> 2 succeed, balance=0
//     await prisma.user.update({ where: { id: user.id }, data: { creditBalanceCents: 10 } })
//     await prisma.creditLedger.create({
//       data: {
//         userId: user.id,
//         amountCents: 10,
//         kind: 'adjustment',
//         description: 'Seed test balance for concurrency test',
//         balanceAfterCents: 10,
//       },
//     })
//     // Align initial 4 cents first? Reset cleanly to 10 by setting adjustment +6
//     await prisma.creditLedger.deleteMany({ where: { userId: user.id } })
//     await prisma.creditLedger.create({
//       data: { userId: user.id, amountCents: 10, kind: 'adjustment', balanceAfterCents: 10 },
//     })

//     const res10 = await Promise.all(
//       runs.slice(0, 10).map((r) => chargeOutcome(user.id, r.id, 'lead_researched')),
//     )
//     const charged10 = res10.filter((r) => r.ok && !('duplicate' in r))
//     assert.equal(charged10.length, 2, 'Expected exactly 2 charges on $0.10 balance')
//     const uAfter10 = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
//     assert.equal(uAfter10.creditBalanceCents, 0, 'Balance must drop to 0, never negative')
//     console.log('PASS 2: $0.10 balance + 10 parallel charges -> 2 debits, balance=0c')

//     // 3. Same (agentRunId, type) x 10 parallel -> single charge only
//     const sessId = `cs_pg_test_${Date.now()}`
//     const topupRes = await Promise.all([
//       recordTopUpFromCheckout({ userId: user.id, sessionId: sessId, amountCents: 500 }),
//       recordTopUpFromCheckout({ userId: user.id, sessionId: sessId, amountCents: 500 }),
//     ])
//     const nonDupTopups = topupRes.filter((r) => r.ok && !r.duplicate)
//     assert.equal(nonDupTopups.length, 1, 'Top-up with same checkout session must apply once')
//     const resumedAgent = await prisma.bookedAgent.findUniqueOrThrow({ where: { id: agent.id } })
//     assert.equal(resumedAgent.status, 'running', 'Top-up should resume out_of_credits agent')
//     console.log('PASS 3: Duplicate top-up webhook x 2 parallel -> credited once, agent resumed')

//     const sameRunRes = await Promise.all(
//       Array.from({ length: 10 }, () => chargeOutcome(user.id, runs[15].id, 'lead_researched')),
//     )
//     const freshCharges = sameRunRes.filter((r) => r.ok && !('duplicate' in r && r.duplicate))
//     assert.equal(freshCharges.length, 1, 'Same (run, type) x 10 parallel must charge only once')
//     const uAfterSame = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
//     assert.equal(uAfterSame.creditBalanceCents, 495, 'Balance must be 500 - 5 = 495')
//     console.log('PASS 4: Same (agentRunId, type) x 10 parallel -> charged once (495c left)')

//     // 4. Parallel refundOutcome x 2 -> refunded once
//     const outcomeToRefund = (freshCharges[0] as { ok: true; outcomeId: string }).outcomeId
//     const refundRes = await Promise.all([
//       refundOutcome({ userId: user.id, outcomeId: outcomeToRefund, reason: 'Parallel test refund' }),
//       refundOutcome({ userId: user.id, outcomeId: outcomeToRefund, reason: 'Parallel test refund' }),
//     ])
//     assert.equal(refundRes.filter((r) => r.ok).length, 1, 'Parallel refunds must succeed once')
//     const uAfterRefund = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
//     assert.equal(uAfterRefund.creditBalanceCents, 500, 'Balance restored to 500')
//     console.log('PASS 5: Parallel refund x 2 -> refunded once (500c restored)')

//     // 5. Reconcile balances check
//     const rec = await reconcileAllBalances()
//     const myMismatch = rec.mismatches.find((m) => m.userId === user.id)
//     assert.equal(myMismatch, undefined, 'Ledger sum must match user.creditBalanceCents')
//     console.log(`PASS 6: reconcileAllBalances() verified ${rec.usersChecked} user(s), 0 mismatch for test user`)
//   } finally {
//     await prisma.user.delete({ where: { id: user.id } }).catch(() => {})
//     await prisma.$disconnect()
//   }
// }

// main().catch((err) => {
//   console.error('Phase 1 PG integration test FAILED:', err)
//   process.exit(1)
// })
