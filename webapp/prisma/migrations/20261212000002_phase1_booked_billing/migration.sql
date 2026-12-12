-- AlterTable
ALTER TABLE "Outcome" ADD COLUMN     "amountCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'charged',
ADD COLUMN     "stripeSyncedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "bookedEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "creditBalanceCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lowBalanceWarnedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CreditLedger" (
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

-- CreateTable
CREATE TABLE "StripeEvent" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StripeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CreditLedger_outcomeId_key" ON "CreditLedger"("outcomeId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditLedger_stripeCheckoutSessionId_key" ON "CreditLedger"("stripeCheckoutSessionId");

-- CreateIndex
CREATE INDEX "CreditLedger_userId_createdAt_idx" ON "CreditLedger"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Outcome_stripeSyncedAt_idx" ON "Outcome"("stripeSyncedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Outcome_agentRunId_type_key" ON "Outcome"("agentRunId", "type");

-- AddForeignKey
ALTER TABLE "CreditLedger" ADD CONSTRAINT "CreditLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
