-- Phase 5: Stripe Control Plane (Tiered Meters, Entitlements, Portal Credit Grants)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "stripeProSubscriptionId" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "activeEntitlements" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE UNIQUE INDEX IF NOT EXISTS "CreditLedger_stripeCreditGrantId_key" ON "CreditLedger"("stripeCreditGrantId");
