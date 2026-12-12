-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "agentRunId" TEXT;

-- AlterTable
ALTER TABLE "EmailAccount" ADD COLUMN     "imapLastUid" INTEGER,
ADD COLUMN     "imapUidValidity" BIGINT;

-- CreateIndex
CREATE UNIQUE INDEX "Booking_agentRunId_key" ON "Booking"("agentRunId");

-- Prevent concurrent double-booking of the exact same confirmed slot
CREATE UNIQUE INDEX IF NOT EXISTS "Booking_meetingPageId_startAt_confirmed_idx"
  ON "Booking" ("meetingPageId", "startAt")
  WHERE "status" = 'confirmed';
