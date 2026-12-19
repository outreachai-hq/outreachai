-- CreateTable
CREATE TABLE IF NOT EXISTS "BulkEmailJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emailAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'sending',
    "gapSeconds" INTEGER NOT NULL DEFAULT 5,
    "lastSentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BulkEmailJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "BulkEmailRecipient" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "company" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "emailMessageId" TEXT,
    "sentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BulkEmailRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BulkEmailJob_userId_createdAt_idx" ON "BulkEmailJob"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BulkEmailJob_status_idx" ON "BulkEmailJob"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "BulkEmailRecipient_jobId_status_idx" ON "BulkEmailRecipient"("jobId", "status");

-- AddForeignKey
ALTER TABLE "BulkEmailJob" ADD CONSTRAINT "BulkEmailJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BulkEmailRecipient" ADD CONSTRAINT "BulkEmailRecipient_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BulkEmailJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;
