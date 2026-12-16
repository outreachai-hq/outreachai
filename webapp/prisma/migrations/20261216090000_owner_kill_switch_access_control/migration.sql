-- Owner kill-switch: global access-control singleton + per-user grant timestamp.

CREATE TABLE IF NOT EXISTS "AccessControl" (
  "id" TEXT NOT NULL DEFAULT 'global',
  "lockdown" BOOLEAN NOT NULL DEFAULT false,
  "gateEpoch" TIMESTAMP(3),
  "updatedByEmail" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccessControl_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "accessGrantedAt" TIMESTAMP(3);
