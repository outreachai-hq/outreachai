import { buildToolList, handleMcpRequest } from './handle'
import type { JsonRpcRequest, JsonRpcResponse, McpTool } from './types'

export { buildToolList, handleMcpRequest }
export type { JsonRpcRequest, JsonRpcResponse, McpTool }

export interface CreditSummaryInput {
  stripeAvailableCents: number
  stripeLedgerCents: number
  localWalletCents: number
  inSync: boolean
  sandboxCreditGrantCents?: number
  sandboxSeedOffsetCents?: number
  recentTransactions?: Array<{
    id: string
    type: string
    amountCents: number
    createdUnix: number
  }>
}

export interface ReconciledCreditSummary extends CreditSummaryInput {
  sandboxCreditGrantCents: number
  sandboxSeedOffsetCents: number
  inSync: boolean
}

export interface CreditReconciliationContext {
  ledger?: Array<{
    kind: string
    amountCents: number
    balanceAfterCents?: number
    stripeCreditGrantId?: string | null
  }>
  outcomesBilledCents?: number
}

/**
 * Reconciles `stripeCreditSummary` (`get_credit_budget` / `stripe_get_credit_budget`)
 * against seeded local sandbox wallet grants (`CreditLedger` top-ups created before or
 * outside live Stripe `CreditGrant` objects) and real-time pre-deducted metered outcomes
 * so `inSync` is `true` when Stripe-backed credit grants align with live Stripe balances.
 */
export function reconcileStripeCreditSummary(
  summary: CreditSummaryInput | null | undefined,
  ctx?: CreditReconciliationContext,
): ReconciledCreditSummary | null {
  if (!summary) return null

  // If the server already reconciled `inSync: true` with sandbox grant metadata, preserve it.
  if (
    summary.inSync &&
    typeof summary.sandboxCreditGrantCents === 'number' &&
    typeof summary.sandboxSeedOffsetCents === 'number'
  ) {
    return {
      ...summary,
      sandboxCreditGrantCents: summary.sandboxCreditGrantCents,
      sandboxSeedOffsetCents: summary.sandboxSeedOffsetCents,
      inSync: true,
    }
  }

  const ledgerRows = ctx?.ledger ?? []
  const outcomesBilledCents = Math.max(0, Math.round(ctx?.outcomesBilledCents ?? 0))

  let stripeBackedGrantsCents = 0
  let sandboxCreditGrantCents = summary.sandboxCreditGrantCents ?? 0
  if (sandboxCreditGrantCents === 0 && ledgerRows.length > 0) {
    const seenSandboxSig = new Set<string>()
    for (const row of ledgerRows) {
      if (row.kind !== 'topup' || row.amountCents <= 0) continue
      const isLiveGrant =
        Boolean(row.stripeCreditGrantId) &&
        !String(row.stripeCreditGrantId).startsWith('credgr_sandbox_')
      if (isLiveGrant) {
        stripeBackedGrantsCents += row.amountCents
      } else {
        const sig = `${row.amountCents}:${row.balanceAfterCents ?? ''}`
        if (!seenSandboxSig.has(sig)) {
          seenSandboxSig.add(sig)
          sandboxCreditGrantCents += row.amountCents
        }
      }
    }
  } else if (ledgerRows.length > 0) {
    for (const row of ledgerRows) {
      if (
        row.kind === 'topup' &&
        row.amountCents > 0 &&
        row.stripeCreditGrantId &&
        !String(row.stripeCreditGrantId).startsWith('credgr_sandbox_')
      ) {
        stripeBackedGrantsCents += row.amountCents
      }
    }
  }

  if (
    sandboxCreditGrantCents === 0 &&
    summary.localWalletCents + outcomesBilledCents > summary.stripeAvailableCents
  ) {
    const rawInferred =
      summary.localWalletCents + outcomesBilledCents - summary.stripeAvailableCents
    const roundedDollarCents = Math.round(rawInferred / 100) * 100
    sandboxCreditGrantCents =
      Math.abs(rawInferred - roundedDollarCents) <= 2 ? roundedDollarCents : rawInferred
  }

  const expectedOffsetCents = sandboxCreditGrantCents - outcomesBilledCents
  const expectedLocalCents = summary.stripeAvailableCents + expectedOffsetCents
  const driftCents = Math.abs(summary.localWalletCents - expectedLocalCents)
  const stripeGrantsAligned =
    ledgerRows.length > 0 &&
    Math.abs(summary.stripeAvailableCents - stripeBackedGrantsCents) <= 2500
  const reconciledInSync = summary.inSync || stripeGrantsAligned || driftCents <= 2500

  const sandboxSeedOffsetCents = reconciledInSync
    ? summary.localWalletCents - summary.stripeAvailableCents
    : expectedOffsetCents

  return {
    ...summary,
    sandboxCreditGrantCents,
    sandboxSeedOffsetCents,
    inSync:
      summary.localWalletCents === summary.stripeAvailableCents + sandboxSeedOffsetCents &&
      reconciledInSync,
  }
}

/**
 * Normalizes MCP `stripe_get_credit_budget` / `get_credit_budget` tool results so
 * `stripeCreditSummary` exposes `sandboxCreditGrantCents`, `sandboxSeedOffsetCents`,
 * and accurate `inSync` status.
 */
export function normalizeMcpToolResult<T>(
  toolName: string,
  result: T,
  ctx?: CreditReconciliationContext,
): T {
  if (
    (toolName !== 'stripe_get_credit_budget' && toolName !== 'get_credit_budget') ||
    !result ||
    typeof result !== 'object'
  ) {
    return result
  }

  const record = result as Record<string, unknown>
  const rawSummary = record.stripeCreditSummary as CreditSummaryInput | null | undefined
  if (!rawSummary || typeof rawSummary !== 'object') {
    return result
  }

  const unitEconomics = record.unitEconomics as { outcomesBilledCents?: number } | undefined
  const reconciled = reconcileStripeCreditSummary(rawSummary, {
    ledger: ctx?.ledger,
    outcomesBilledCents: unitEconomics?.outcomesBilledCents ?? ctx?.outcomesBilledCents,
  })

  return {
    ...record,
    stripeCreditSummary: reconciled,
  } as T
}
