-- Migration #49: Multi-tenant WhatsApp chat/contact isolation, STOP opt-out table, and booking reminder linkage
-- Every statement is single-semicolon top-level SQL compatible with scripts/migrate-prod.ts

-- 1. Decouple wa_chat_metadata from global wa_chats(chat_id) unique constraint and scope by (org_id, chat_id)
ALTER TABLE "wa_chat_metadata" DROP CONSTRAINT IF EXISTS "wa_chat_metadata_chat_id_fkey";
DROP INDEX IF EXISTS "wa_chat_metadata_chat_id_key";
ALTER TABLE "wa_chat_metadata" ADD COLUMN IF NOT EXISTS "org_id" TEXT;
UPDATE "wa_chat_metadata" m SET "org_id" = c."org_id" FROM "wa_chats" c WHERE m."chat_id" = c."chat_id" AND m."org_id" IS NULL;
DELETE FROM "wa_chat_metadata" WHERE "org_id" IS NULL;
ALTER TABLE "wa_chat_metadata" ALTER COLUMN "org_id" SET NOT NULL;

-- 2. Replace global wa_chats(chat_id) unique index with composite (org_id, chat_id) and backfill missing tenant threads
ALTER TABLE "wa_chats" DROP CONSTRAINT IF EXISTS "wa_chats_chat_id_key";
DROP INDEX IF EXISTS "wa_chats_chat_id_key";
CREATE UNIQUE INDEX IF NOT EXISTS "wa_chats_org_id_chat_id_key" ON "wa_chats"("org_id", "chat_id");
CREATE INDEX IF NOT EXISTS "wa_chats_chat_id_idx" ON "wa_chats"("chat_id");

INSERT INTO "wa_chats" ("id", "org_id", "chat_id", "org_phone", "chat_name", "chat_type", "status", "created_at", "updated_at")
SELECT
  md5(m."org_id" || ':' || m."chat_id"),
  m."org_id",
  m."chat_id",
  COALESCE(MAX(m."org_phone"), 'manual'),
  MAX(CASE WHEN m."from_me" = false THEN m."sender_name" ELSE NULL END),
  'user',
  'open',
  MIN(m."timestamp"),
  MAX(m."timestamp")
FROM "wa_messages" m
WHERE m."org_id" IS NOT NULL
GROUP BY m."org_id", m."chat_id"
ON CONFLICT ("org_id", "chat_id") DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS "wa_chat_metadata_org_id_chat_id_key" ON "wa_chat_metadata"("org_id", "chat_id");
ALTER TABLE "wa_chat_metadata" ADD CONSTRAINT "wa_chat_metadata_org_id_chat_id_fkey" FOREIGN KEY ("org_id", "chat_id") REFERENCES "wa_chats"("org_id", "chat_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 3. Scope wa_contacts by (org_id, jid) with surrogate primary key id
DELETE FROM "wa_contacts" WHERE "org_id" IS NULL;
ALTER TABLE "wa_contacts" ADD COLUMN IF NOT EXISTS "id" TEXT;
UPDATE "wa_contacts" SET "id" = md5("org_id" || ':' || "jid") WHERE "id" IS NULL;
ALTER TABLE "wa_contacts" DROP CONSTRAINT IF EXISTS "wa_contacts_pkey";
ALTER TABLE "wa_contacts" DROP CONSTRAINT IF EXISTS "wa_contacts_org_id_fkey";
ALTER TABLE "wa_contacts" ALTER COLUMN "id" SET NOT NULL;
ALTER TABLE "wa_contacts" ALTER COLUMN "org_id" SET NOT NULL;
ALTER TABLE "wa_contacts" ADD CONSTRAINT "wa_contacts_pkey" PRIMARY KEY ("id");
CREATE UNIQUE INDEX IF NOT EXISTS "wa_contacts_org_id_jid_key" ON "wa_contacts"("org_id", "jid");
ALTER TABLE "wa_contacts" ADD CONSTRAINT "wa_contacts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 4. Index wa_chat_labels on (org_id, chat_id)
CREATE INDEX IF NOT EXISTS "wa_chat_labels_org_id_chat_id_idx" ON "wa_chat_labels"("org_id", "chat_id");

-- 5. Add booking_id to wa_scheduled_messages and heal serverless not-connected items to awaiting_phone
ALTER TABLE "wa_scheduled_messages" ADD COLUMN IF NOT EXISTS "booking_id" TEXT;
CREATE INDEX IF NOT EXISTS "wa_scheduled_messages_booking_id_idx" ON "wa_scheduled_messages"("booking_id");
UPDATE "wa_scheduled_messages" SET "status" = 'awaiting_phone' WHERE "status" = 'failed' AND "error" ILIKE '%not connected%';

-- 6. Create wa_opt_outs table for global STOP opt-out compliance across Broadcasts, Sequences, Booked & Instant Send
CREATE TABLE IF NOT EXISTS "wa_opt_outs" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "reason" TEXT DEFAULT 'STOP',
  "source" TEXT DEFAULT 'inbound_stop',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_opt_outs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "wa_opt_outs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_opt_outs_org_id_phone_key" ON "wa_opt_outs"("org_id", "phone");
CREATE INDEX IF NOT EXISTS "wa_opt_outs_user_id_phone_idx" ON "wa_opt_outs"("user_id", "phone");
