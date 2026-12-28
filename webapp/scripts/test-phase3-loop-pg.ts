// PAYMENTS OFF: everything is free right now.
// To bring payments back: delete the FREE MODE code below, then select everything
// under "ORIGINAL PAYMENT CODE" and press Ctrl+/ to uncomment it.

// ===== FREE MODE =====
console.log('Skipped: payments are turned off.')

export {}

// ===== ORIGINAL PAYMENT CODE =====
// /**
//  * Phase 3 Real PostgreSQL 17 Integration Test:
//  * Exercises concurrent booking race lock + partial unique index + full
//  * Booked outcome lifecycle ($0.05 -> $2.00 -> $25.00) + CRM Deal progression
//  * ("Meeting booked" -> "Meeting held") + double-entry CreditLedger verification.
//  */
// import crypto from 'crypto'
// import { NextRequest } from 'next/server'
// import { prisma } from '../lib/prisma'
// import { chargeOutcome, recordTopUpFromCheckout } from '../lib/billing'
// import { applyTransition, claimDueRuns, executeAgentRun } from '../lib/booked/runner'
// import { createBookingRunToken } from '../lib/booked/tokens'
// import { candidateSlotsForDate, localDateInTz } from '../lib/meetingSlots'
// import { POST as bookMeetingPost } from '../app/api/meetings/[slug]/book/route'

// async function main() {
//   const tag = `p3_${crypto.randomBytes(4).toString('hex')}`
//   const userId = `u_${tag}`
//   const listId = `ll_${tag}`
//   const agentId = `ag_${tag}`
//   const leadId = `lead_${tag}`
//   const runId = `run_${tag}`
//   const run2Id = `run2_${tag}`
//   const lead2Id = `lead2_${tag}`
//   const pageId = `mp_${tag}`
//   const slug = `meet-${tag}`

//   try {
//     // 1. Seed User ($50.00 balance = 5000 cents via Ledger so reconcile matches)
//     await prisma.user.create({
//       data: {
//         id: userId,
//         email: `${tag}@test.local`,
//         name: 'Akhilesh Demo',
//         creditBalanceCents: 5000,
//         bookedEnabled: true,
//       },
//     })
//     await prisma.creditLedger.create({
//       data: {
//         userId,
//         amountCents: 5000,
//         balanceAfterCents: 5000,
//         kind: 'topup',
//         description: `init_${tag}`,
//       },
//     })

//     await prisma.meetingPage.create({
//       data: {
//         id: pageId,
//         userId,
//         slug,
//         title: '15-min Product Walkthrough',
//         duration: 30,
//         timezone: 'Asia/Kolkata',
//         weeklyHours: { mon: [[9, 17]], tue: [[9, 17]], wed: [[9, 17]], thu: [[9, 17]], fri: [[9, 17]] },
//         active: true,
//       },
//     })

//     await prisma.leadList.create({ data: { id: listId, userId, name: `List ${tag}` } })
//     await prisma.lead.create({
//       data: {
//         id: leadId,
//         leadListId: listId,
//         firstName: 'Rahul',
//         lastName: 'Mehta',
//         company: 'PhonePe',
//         email: `rahul.${tag}@phonepe.example`,
//         score: 86,
//       },
//     })

//     await prisma.bookedAgent.create({
//       data: {
//         id: agentId,
//         userId,
//         name: `Agent ${tag}`,
//         targetRole: 'VP Payments',
//         targetRegion: 'India',
//         meetingPageId: pageId,
//         status: 'running',
//         offerBrief: 'Automated payment webhook reconciliation in 15 minutes.',
//       },
//     })

//     await prisma.agentRun.create({
//       data: {
//         id: runId,
//         agentId,
//         leadId,
//         status: 'active',
//         currentStep: 'classifying',
//         emailSubject: 'Settlement QA',
//         emailBody: 'Hi Rahul, noticed PhonePe scales payouts.',
//         replyBody: 'Yes, happy to do a quick call next week — share your calendar?',
//         nextActionAt: new Date(),
//       },
//     })

//     // Step A: Charge $0.05 lead_researched
//     const r0 = await chargeOutcome(userId, runId, 'lead_researched')
//     if (!r0.ok || !('balanceAfterCents' in r0) || r0.balanceAfterCents !== 4995) {
//       throw new Error(`Unexpected lead_researched charge: ${JSON.stringify(r0)}`)
//     }
//     console.log('PASS 1: $0.05 lead_researched charged -> balance 4995 cents')

//     // Step B: Positive reply classified at 0.91 -> charges $2.00 positive_reply -> booking step
//     const runRow = await prisma.agentRun.findUniqueOrThrow({
//       where: { id: runId },
//       include: { lead: { select: { email: true } }, agent: { select: { userId: true } } },
//     })
//     await applyTransition(
//       runRow,
//       { type: 'REPLY_CLASSIFIED', label: 'interested', confidence: 0.91, now: new Date() },
//       { userId, leadEmail: runRow.lead.email },
//     )

//     const afterReply = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
//     if (afterReply.creditBalanceCents !== 4795) {
//       throw new Error(`Expected 4795 cents after $2 positive_reply, got ${afterReply.creditBalanceCents}`)
//     }
//     console.log('PASS 2: $2.00 positive_reply charged -> balance 4795 cents')

//     // Step C: Concurrent double-booking race test via actual POST route handler!
//     // First slot the page really offers, a week out (the book route rejects anything else).
//     const slotPage = {
//       duration: 30,
//       timezone: 'Asia/Kolkata',
//       bufferMins: 15,
//       weeklyHours: { mon: [[9, 17]], tue: [[9, 17]], wed: [[9, 17]], thu: [[9, 17]], fri: [[9, 17]] },
//     }
//     let slotStart: Date | null = null
//     for (let d = 7; d <= 14 && !slotStart; d++) {
//       const dateStr = localDateInTz(new Date(Date.now() + d * 86_400_000), slotPage.timezone)
//       slotStart = candidateSlotsForDate(slotPage, dateStr)[0]?.startAt ?? null
//     }
//     if (!slotStart) throw new Error('No offered slot found in the next 2 weeks')
//     const bookAt: Date = slotStart
//     const token = createBookingRunToken(runId)
//     const makeReq = (name: string) =>
//       new NextRequest(`http://localhost/api/meetings/${slug}/book`, {
//         method: 'POST',
//         headers: { 'Content-Type': 'application/json' },
//         body: JSON.stringify({
//           startAt: bookAt.toISOString(),
//           guestName: name,
//           guestEmail: `rahul.${tag}@phonepe.example`,
//           r: token,
//         }),
//       })

//     const [resp1, resp2] = await Promise.all([
//       bookMeetingPost(makeReq('Rahul First'), { params: Promise.resolve({ slug }) }),
//       bookMeetingPost(makeReq('Rahul Second'), { params: Promise.resolve({ slug }) }),
//     ])

//     const statuses = [resp1.status, resp2.status].sort()
//     if (statuses[0] !== 200 || statuses[1] !== 409) {
//       throw new Error(`Expected [200, 409] from concurrent booking race, got ${JSON.stringify(statuses)}`)
//     }
//     console.log('PASS 3: Concurrent double-booking race returned exact [200, 409]')

//     const postBookRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })
//     if (!postBookRun.bookingId || !postBookRun.dealId) {
//       throw new Error(`Expected bookingId & dealId set on AgentRun, got ${JSON.stringify(postBookRun)}`)
//     }
//     const dealAfterBook = await prisma.deal.findUniqueOrThrow({
//       where: { id: postBookRun.dealId },
//       include: { stage: true },
//     })
//     if (!/meeting\s*booked/i.test(dealAfterBook.stage.name)) {
//       throw new Error(`Expected Deal in "Meeting booked", got "${dealAfterBook.stage.name}"`)
//     }
//     console.log(`PASS 4: Booking linked & CRM Deal created in "${dealAfterBook.stage.name}"`)

//     // Step D: Advance Booking endAt 49h into the past & run executeAgentRun -> verifies meeting & charges $25.00
//     const pastEnd = new Date(Date.now() - 49 * 60 * 60 * 1000)
//     await prisma.booking.update({
//       where: { id: postBookRun.bookingId },
//       data: { startAt: new Date(pastEnd.getTime() - 30 * 60 * 1000), endAt: pastEnd },
//     })
//     await prisma.agentRun.update({
//       where: { id: runId },
//       data: { nextActionAt: new Date(Date.now() - 1000), lockedUntil: null },
//     })

//     await executeAgentRun(runId)

//     const finalRun = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } })
//     if (!finalRun.meetingVerified || finalRun.currentStep !== 'meeting_verified') {
//       throw new Error(`Expected meetingVerified=true & currentStep='meeting_verified', got ${finalRun.currentStep}`)
//     }

//     const finalDeal = await prisma.deal.findUniqueOrThrow({
//       where: { id: postBookRun.dealId },
//       include: { stage: true },
//     })
//     if (!/meeting\s*held/i.test(finalDeal.stage.name)) {
//       throw new Error(`Expected Deal advanced to "Meeting held", got "${finalDeal.stage.name}"`)
//     }

//     const finalUser = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
//     if (finalUser.creditBalanceCents !== 2295) {
//       throw new Error(`Expected 2295 cents after $25.00 meeting_verified, got ${finalUser.creditBalanceCents}`)
//     }

//     const ledgerSum = await prisma.creditLedger.aggregate({
//       where: { userId },
//       _sum: { amountCents: true },
//     })
//     if (ledgerSum._sum.amountCents !== finalUser.creditBalanceCents) {
//       throw new Error(`Ledger drift! sum=${ledgerSum._sum.amountCents}, balance=${finalUser.creditBalanceCents}`)
//     }

//     console.log(
//       `PASS 5: $25.00 meeting_verified charged, Deal -> "${finalDeal.stage.name}", ledger invariant 2295 == 2295`,
//     )

//     // Step E: pay-before-deliver. With $1.00 left, a run at 'booking' must NOT send the
//     // booking link or create a positive_reply charge; it stays queued and resumes after a top-up.
//     await prisma.$transaction([
//       prisma.user.update({ where: { id: userId }, data: { creditBalanceCents: 100 } }),
//       prisma.creditLedger.create({
//         data: { userId, amountCents: 100 - 2295, kind: 'adjustment', description: 'test drain', balanceAfterCents: 100 },
//       }),
//     ])
//     await prisma.lead.create({
//       data: { id: lead2Id, leadListId: listId, firstName: 'Neha', company: 'Razorpay', email: `neha.${tag}@razorpay.example` },
//     })
//     await prisma.agentRun.create({
//       data: {
//         id: run2Id,
//         agentId,
//         leadId: lead2Id,
//         status: 'active',
//         currentStep: 'booking',
//         replyClass: 'interested',
//         emailSubject: 'Settlement QA',
//         nextActionAt: new Date(Date.now() - 1000),
//       },
//     })

//     await executeAgentRun(run2Id)

//     const [run2, agentAfter, sentForRun2, chargeForRun2] = await Promise.all([
//       prisma.agentRun.findUniqueOrThrow({ where: { id: run2Id } }),
//       prisma.bookedAgent.findUniqueOrThrow({ where: { id: agentId } }),
//       prisma.emailMessage.count({ where: { agentRunId: run2Id } }),
//       prisma.outcome.count({ where: { agentRunId: run2Id } }),
//     ])
//     if (sentForRun2 !== 0 || chargeForRun2 !== 0) {
//       throw new Error(`Booking link sent or charged without credits (emails=${sentForRun2}, outcomes=${chargeForRun2})`)
//     }
//     if (run2.status !== 'active' || run2.currentStep !== 'booking' || agentAfter.status !== 'out_of_credits') {
//       throw new Error(`Expected run active@booking + agent out_of_credits, got ${run2.status}@${run2.currentStep} / ${agentAfter.status}`)
//     }
//     if ((await claimDueRuns(10, agentId)).length !== 0) {
//       throw new Error('Run claimed while agent is out_of_credits')
//     }
//     console.log('PASS 6: $1.00 balance -> booking link withheld, no charge, run queued, agent out_of_credits')

//     await recordTopUpFromCheckout({ userId, sessionId: `cs_${tag}`, amountCents: 5000 })
//     const reclaimed = await claimDueRuns(10, agentId)
//     if (!reclaimed.includes(run2Id)) {
//       throw new Error(`Expected run to be claimable after top-up, got ${JSON.stringify(reclaimed)}`)
//     }
//     await prisma.agentRun.update({ where: { id: run2Id }, data: { lockedUntil: null } })
//     console.log('PASS 7: Top-up resumes the agent and the queued run is picked up again')
//     console.log('\nALL PHASE 3 POSTGRES INTEGRATION TESTS PASSED!')
//   } finally {
//     await prisma.dealActivity.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.deal.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.pipelineStage.deleteMany({ where: { pipeline: { userId } } }).catch(() => {})
//     await prisma.pipeline.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.booking.deleteMany({ where: { meetingPageId: pageId } }).catch(() => {})
//     await prisma.meetingPage.deleteMany({ where: { id: pageId } }).catch(() => {})
//     await prisma.agentEvent.deleteMany({ where: { agentRun: { agentId } } }).catch(() => {})
//     await prisma.emailMessage.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.outcome.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.creditLedger.deleteMany({ where: { userId } }).catch(() => {})
//     await prisma.agentRun.deleteMany({ where: { agentId } }).catch(() => {})
//     await prisma.bookedAgent.deleteMany({ where: { id: agentId } }).catch(() => {})
//     await prisma.lead.deleteMany({ where: { leadListId: listId } }).catch(() => {})
//     await prisma.leadList.deleteMany({ where: { id: listId } }).catch(() => {})
//     await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {})
//     await prisma.$disconnect()
//   }
// }

// main().catch((err) => {
//   console.error(err)
//   process.exit(1)
// })
