-- AlterTable
ALTER TABLE "AgentRun" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "bookingId" TEXT,
ADD COLUMN     "dealId" TEXT,
ADD COLUMN     "followUpsSent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastMessageId" TEXT,
ADD COLUMN     "lockedUntil" TIMESTAMP(3),
ADD COLUMN     "nextActionAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "rebuttalsSent" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'active';

-- AlterTable
ALTER TABLE "BookedAgent" ADD COLUMN     "autoWinDeal" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "companyAddress" TEXT,
ADD COLUMN     "dailyNewLeads" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "lastTickAt" TIMESTAMP(3),
ADD COLUMN     "meetingPageId" TEXT,
ADD COLUMN     "minScore" INTEGER NOT NULL DEFAULT 55,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'approve',
ADD COLUMN     "monthlyBudgetCents" INTEGER,
ADD COLUMN     "offerBrief" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "pausedReason" TEXT,
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata';

-- AlterTable
ALTER TABLE "DraftMessage" ADD COLUMN     "agentRunId" TEXT;

-- AlterTable
ALTER TABLE "EmailMessage" ADD COLUMN     "agentRunId" TEXT,
ADD COLUMN     "inReplyTo" TEXT,
ADD COLUMN     "messageId" TEXT;

-- CreateTable
CREATE TABLE "AgentEvent" (
    "id" TEXT NOT NULL,
    "agentRunId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentEvent_agentRunId_createdAt_idx" ON "AgentEvent"("agentRunId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_bookingId_key" ON "AgentRun"("bookingId");

-- CreateIndex
CREATE INDEX "AgentRun_status_nextActionAt_idx" ON "AgentRun"("status", "nextActionAt");

-- CreateIndex
CREATE UNIQUE INDEX "AgentRun_agentId_leadId_key" ON "AgentRun"("agentId", "leadId");

-- CreateIndex
CREATE INDEX "DraftMessage_agentRunId_idx" ON "DraftMessage"("agentRunId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_messageId_key" ON "EmailMessage"("messageId");

-- CreateIndex
CREATE INDEX "EmailMessage_agentRunId_idx" ON "EmailMessage"("agentRunId");

-- AddForeignKey
ALTER TABLE "AgentEvent" ADD CONSTRAINT "AgentEvent_agentRunId_fkey" FOREIGN KEY ("agentRunId") REFERENCES "AgentRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
