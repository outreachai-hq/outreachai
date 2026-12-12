-- Booked Production Plan (Phase 1-3): Billing Ledger, Meter Outbox, Agent Engine, Reply Threading & Booking Race Guard
-- Designed for statement-by-statement idempotent execution via scripts/migrate-prod.ts

-- User billing & rollout columns
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "creditBalanceCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lowBalanceWarnedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "bookedEnabled" BOOLEAN NOT NULL DEFAULT false;

-- Incremental IMAP cursor columns & cleanup stale SES config-set default on EmailAccount
ALTER TABLE "EmailAccount" ADD COLUMN IF NOT EXISTS "imapUidValidity" BIGINT;
ALTER TABLE "EmailAccount" ADD COLUMN IF NOT EXISTS "imapLastUid" INTEGER;
ALTER TABLE "EmailAccount" ALTER COLUMN "sesConfigurationSet" DROP DEFAULT;

-- RFC 5322 reply threading & run correlation on EmailMessage
ALTER TABLE "EmailMessage" ADD COLUMN IF NOT EXISTS "messageId" TEXT;
ALTER TABLE "EmailMessage" ADD COLUMN IF NOT EXISTS "inReplyTo" TEXT;
ALTER TABLE "EmailMessage" ADD COLUMN IF NOT EXISTS "agentRunId" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "EmailMessage_messageId_key" ON "EmailMessage"("messageId");
CREATE INDEX IF NOT EXISTS "EmailMessage_agentRunId_idx" ON "EmailMessage"("agentRunId");

-- Approval-mode Outreach Queue linkage on DraftMessage
ALTER TABLE "DraftMessage" ADD COLUMN IF NOT EXISTS "agentRunId" TEXT;
CREATE INDEX IF NOT EXISTS "DraftMessage_agentRunId_idx" ON "DraftMessage"("agentRunId");

-- Booking run linkage, no-show dispute timestamp, and confirmed-slot race guard
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "agentRunId" TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "noShowAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "Booking_agentRunId_key" ON "Booking"("agentRunId");
CREATE UNIQUE INDEX IF NOT EXISTS "Booking_confirmed_slot_unique_idx" ON "Booking"("meetingPageId", "startAt") WHERE "status" = 'confirmed';

-- CreditLedger table
CREATE TABLE IF NOT EXISTS "CreditLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT,
    "outcomeId" TEXT,
    "stripeCheckoutSessionId" TEXT,
    "stripeCreditGrantId" TEXT,
    "balanceAfterCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditLedger_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CreditLedger_outcomeId_key" ON "CreditLedger"("outcomeId");
CREATE UNIQUE INDEX IF NOT EXISTS "CreditLedger_stripeCheckoutSessionId_key" ON "CreditLedger"("stripeCheckoutSessionId");
CREATE INDEX IF NOT EXISTS "CreditLedger_userId_createdAt_idx" ON "CreditLedger"("userId", "createdAt");
ALTER TABLE "CreditLedger" ADD CONSTRAINT "CreditLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- StripeEvent webhook deduplication table
CREATE TABLE IF NOT EXISTS "StripeEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StripeEvent_pkey" PRIMARY KEY ("id")
);

-- AgentEvent observability timeline table
CREATE TABLE IF NOT EXISTS "AgentEvent" (
    "id" TEXT NOT NULL,
    "agentRunId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AgentEvent_agentRunId_createdAt_idx" ON "AgentEvent"("agentRunId", "createdAt");
ALTER TABLE "AgentEvent" ADD CONSTRAINT "AgentEvent_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- BookedAgent new configuration & safety fields
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "mode" TEXT NOT NULL DEFAULT 'approve';
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "minScore" INTEGER NOT NULL DEFAULT 55;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "dailyNewLeads" INTEGER NOT NULL DEFAULT 20;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "monthlyBudgetCents" INTEGER;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "meetingPageId" TEXT;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "offerBrief" TEXT NOT NULL DEFAULT '';
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "pausedReason" TEXT;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata';
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "companyAddress" TEXT;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "autoWinDeal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BookedAgent" ADD COLUMN IF NOT EXISTS "lastTickAt" TIMESTAMP(3);

-- AgentRun concurrency lease, retry/rebuttal counters, and outcome state fields
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "nextActionAt" TIMESTAMP(3);
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "lockedUntil" TIMESTAMP(3);
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "followUpsSent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "rebuttalsSent" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "lastMessageId" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "bookingId" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "dealId" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "replyConfidence" DOUBLE PRECISION;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "replyReason" TEXT;
ALTER TABLE "AgentRun" ADD COLUMN IF NOT EXISTS "noShowReportedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "AgentRun_bookingId_key" ON "AgentRun"("bookingId");
CREATE UNIQUE INDEX IF NOT EXISTS "AgentRun_agentId_leadId_key" ON "AgentRun"("agentId", "leadId");
CREATE INDEX IF NOT EXISTS "AgentRun_status_nextActionAt_idx" ON "AgentRun"("status", "nextActionAt");

-- Outcome integer cents, refund status, outbox sync timestamp, and idempotency unique key
ALTER TABLE "Outcome" ADD COLUMN IF NOT EXISTS "amountCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Outcome" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'charged';
ALTER TABLE "Outcome" ADD COLUMN IF NOT EXISTS "stripeSyncedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "Outcome_agentRunId_type_key" ON "Outcome"("agentRunId", "type");
CREATE INDEX IF NOT EXISTS "Outcome_status_stripeSyncedAt_idx" ON "Outcome"("status", "stripeSyncedAt");
