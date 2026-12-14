-- WhatsApp Broadcast Campaigns + Meeting Reminder Confirmation Schema
-- Flat idempotent statements compatible with scripts/migrate-prod.ts

ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "guestPhone" TEXT;
ALTER TABLE "Booking" ADD COLUMN IF NOT EXISTS "whatsappConfirmed" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "Booking_guestPhone_idx" ON "Booking"("guestPhone");

CREATE TABLE IF NOT EXISTS "wa_broadcasts" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "lead_list_id" TEXT,
  "template_body" TEXT NOT NULL,
  "daily_cap" INTEGER NOT NULL DEFAULT 50,
  "min_jitter_sec" INTEGER NOT NULL DEFAULT 20,
  "max_jitter_sec" INTEGER NOT NULL DEFAULT 45,
  "status" TEXT NOT NULL DEFAULT 'active',
  "total_recipients" INTEGER NOT NULL DEFAULT 0,
  "sent_count" INTEGER NOT NULL DEFAULT 0,
  "failed_count" INTEGER NOT NULL DEFAULT 0,
  "skipped_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_broadcasts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wa_broadcasts_org_id_idx" ON "wa_broadcasts"("org_id");
CREATE INDEX IF NOT EXISTS "wa_broadcasts_user_id_idx" ON "wa_broadcasts"("user_id");
CREATE INDEX IF NOT EXISTS "wa_broadcasts_status_idx" ON "wa_broadcasts"("status");

ALTER TABLE "wa_broadcasts"
  ADD CONSTRAINT "wa_broadcasts_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_broadcast_recipients" (
  "id" TEXT NOT NULL,
  "broadcast_id" TEXT NOT NULL,
  "lead_id" TEXT,
  "phone" TEXT NOT NULL,
  "recipient_name" TEXT,
  "company" TEXT,
  "rendered_message" TEXT NOT NULL,
  "scheduled_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "sent_at" TIMESTAMPTZ(6),
  "error" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_broadcast_recipients_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wa_broadcast_recipients_broadcast_id_status_idx" ON "wa_broadcast_recipients"("broadcast_id", "status");
CREATE INDEX IF NOT EXISTS "wa_broadcast_recipients_scheduled_at_status_idx" ON "wa_broadcast_recipients"("scheduled_at", "status");
CREATE INDEX IF NOT EXISTS "wa_broadcast_recipients_phone_idx" ON "wa_broadcast_recipients"("phone");

ALTER TABLE "wa_broadcast_recipients"
  ADD CONSTRAINT "wa_broadcast_recipients_broadcast_id_fkey"
  FOREIGN KEY ("broadcast_id") REFERENCES "wa_broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
