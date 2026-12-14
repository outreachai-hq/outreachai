-- 24/7 Persistent WhatsApp Worker Bus, Single-Leader Lease Lock & Media Vault Schema
-- Flat idempotent statements compatible with scripts/migrate-prod.ts

ALTER TABLE "wa_phones" ADD COLUMN IF NOT EXISTS "pairing_code" TEXT;
ALTER TABLE "wa_phones" ADD COLUMN IF NOT EXISTS "lease_owner_id" TEXT;
ALTER TABLE "wa_phones" ADD COLUMN IF NOT EXISTS "lease_expires_at" TIMESTAMPTZ(6);

ALTER TABLE "wa_scheduled_messages" ADD COLUMN IF NOT EXISTS "media_url" TEXT;
ALTER TABLE "wa_scheduled_messages" ADD COLUMN IF NOT EXISTS "media_type" TEXT;
ALTER TABLE "wa_scheduled_messages" ADD COLUMN IF NOT EXISTS "media_filename" TEXT;

ALTER TABLE "wa_broadcasts" ADD COLUMN IF NOT EXISTS "media_url" TEXT;
ALTER TABLE "wa_broadcasts" ADD COLUMN IF NOT EXISTS "media_type" TEXT;
ALTER TABLE "wa_broadcasts" ADD COLUMN IF NOT EXISTS "media_filename" TEXT;

CREATE TABLE IF NOT EXISTS "wa_worker_nodes" (
  "worker_id" TEXT NOT NULL,
  "hostname" TEXT NOT NULL,
  "pid" INTEGER NOT NULL DEFAULT 0,
  "version" TEXT NOT NULL DEFAULT '1.0.0',
  "status" TEXT NOT NULL DEFAULT 'online',
  "connected_phones" INTEGER NOT NULL DEFAULT 0,
  "processed_commands" INTEGER NOT NULL DEFAULT 0,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_heartbeat_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease_expires_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "wa_worker_nodes_pkey" PRIMARY KEY ("worker_id")
);

CREATE INDEX IF NOT EXISTS "wa_worker_nodes_status_lease_expires_at_idx"
  ON "wa_worker_nodes"("status", "lease_expires_at");

CREATE TABLE IF NOT EXISTS "wa_worker_commands" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "phone_id" TEXT,
  "action" TEXT NOT NULL,
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "result" JSONB,
  "error" TEXT,
  "worker_id" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(6),
  CONSTRAINT "wa_worker_commands_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wa_worker_commands_status_created_at_idx"
  ON "wa_worker_commands"("status", "created_at");
CREATE INDEX IF NOT EXISTS "wa_worker_commands_org_id_idx"
  ON "wa_worker_commands"("org_id");

ALTER TABLE "wa_worker_commands"
  ADD CONSTRAINT "wa_worker_commands_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_media_assets" (
  "id" TEXT NOT NULL,
  "org_id" TEXT NOT NULL,
  "access_token" TEXT NOT NULL,
  "direction" TEXT NOT NULL DEFAULT 'outbound',
  "media_type" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "duration_sec" INTEGER,
  "data_base64" TEXT NOT NULL,
  "transcript" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_media_assets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wa_media_assets_access_token_key"
  ON "wa_media_assets"("access_token");
CREATE INDEX IF NOT EXISTS "wa_media_assets_org_id_created_at_idx"
  ON "wa_media_assets"("org_id", "created_at");

ALTER TABLE "wa_media_assets"
  ADD CONSTRAINT "wa_media_assets_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
