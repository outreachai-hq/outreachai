/**
 * Phase 2 Real PostgreSQL 17 Integration Test:
 * Verifies concurrent claimDueRuns SKIP LOCKED safety + pause/budget stops.
 */
import crypto from 'crypto'
import { prisma } from '../lib/prisma'
import { claimDueRuns, pauseAgent } from '../lib/booked/runner'

async function main() {
  const tag = `p2_${crypto.randomBytes(4).toString('hex')}`
  const userId = `u_${tag}`
  const listId = `ll_${tag}`
  const agentId = `ag_${tag}`
  const leadIds: string[] = []
  const runIds: string[] = []

  try {
    await prisma.user.create({
      data: {
        id: userId,
        email: `${tag}@test.local`,
        name: 'Phase 2 PG Test',
        bookedEnabled: true,
        creditBalanceCents: 5000,
      },
    })

    await prisma.leadList.create({
      data: { id: listId, userId, name: `Booked ${tag}` },
    })

    await prisma.bookedAgent.create({
      data: {
        id: agentId,
        userId,
        name: `Agent ${tag}`,
        status: 'running',
        targetRole: 'CTO',
        targetRegion: 'India',
        mode: 'approve',
      },
    })

    const past = new Date(Date.now() - 60_000)
    for (let i = 0; i < 6; i++) {
      const leadId = `lead_${tag}_${i}`
      const runId = `run_${tag}_${i}`
      leadIds.push(leadId)
      runIds.push(runId)

      await prisma.lead.create({
        data: {
          id: leadId,
          leadListId: listId,
          firstName: `Alex${i}`,
          lastName: 'Doe',
          email: `alex${i}.${tag}@example.com`,
          score: 75,
        },
      })
      await prisma.agentRun.create({
        data: {
          id: runId,
          agentId,
          leadId,
          status: 'active',
          currentStep: 'draft',
          nextActionAt: past,
        },
      })
    }

    // 1. Two concurrent claimDueRuns(4) calls must NEVER overlap on any run ID
    const [claimA, claimB] = await Promise.all([
      claimDueRuns(4, agentId),
      claimDueRuns(4, agentId),
    ])

    const overlap = claimA.filter((id) => claimB.includes(id))
    if (overlap.length > 0) {
      throw new Error(`SKIP LOCKED FAILED: overlapping claims ${overlap.join(', ')}`)
    }
    const union = new Set([...claimA, ...claimB])
    if (union.size !== 6) {
      throw new Error(`Expected all 6 runs claimed across two workers, got ${union.size}`)
    }
    console.log(`PASS 1: Concurrent claimDueRuns claimed ${claimA.length} + ${claimB.length} = 6 with 0 overlap`)

    // 2. Third claim while lockedUntil is active must return 0
    const claimC = await claimDueRuns(4, agentId)
    if (claimC.length !== 0) {
      throw new Error(`Expected 0 locked runs, got ${claimC.length}`)
    }
    console.log('PASS 2: Locked runs are skipped until lock expires')

    // 3. Expired lock becomes claimable again
    await prisma.agentRun.updateMany({
      where: { id: { in: runIds.slice(0, 2) } },
      data: { lockedUntil: new Date(Date.now() - 10_000) },
    })
    const expiredClaim = await claimDueRuns(5, agentId)
    if (expiredClaim.length !== 2) {
      throw new Error(`Expected 2 expired-lock runs, got ${expiredClaim.length}`)
    }
    console.log('PASS 3: Expired locks are reclaimed cleanly')

    // 4. pauseAgent stops further claiming immediately
    await prisma.agentRun.updateMany({
      where: { id: { in: runIds } },
      data: { lockedUntil: null },
    })
    await pauseAgent(agentId, userId, 'paused', 'Monthly budget reached')
    const pausedClaim = await claimDueRuns(10, agentId)
    if (pausedClaim.length !== 0) {
      throw new Error(`Expected 0 runs claimed after pauseAgent, got ${pausedClaim.length}`)
    }
    console.log('PASS 4: Paused/out-of-budget agent claims 0 runs')

    console.log('\nALL PHASE 2 POSTGRES TESTS PASSED!')
  } finally {
    await prisma.agentEvent.deleteMany({ where: { agentRunId: { in: runIds } } }).catch(() => {})
    await prisma.agentRun.deleteMany({ where: { id: { in: runIds } } }).catch(() => {})
    await prisma.bookedAgent.deleteMany({ where: { id: agentId } }).catch(() => {})
    await prisma.lead.deleteMany({ where: { id: { in: leadIds } } }).catch(() => {})
    await prisma.leadList.deleteMany({ where: { id: listId } }).catch(() => {})
    await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {})
    await prisma.$disconnect()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
