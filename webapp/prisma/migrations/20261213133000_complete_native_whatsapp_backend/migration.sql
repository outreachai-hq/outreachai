-- Complete Native OutreachAI WhatsApp Backend & Chat Persistence Schema
-- Flat idempotent DDL statements compatible with scripts/migrate-prod.ts

ALTER TABLE "wa_chats" ADD COLUMN IF NOT EXISTS "chat_image_timestamp" TIMESTAMPTZ(6);
ALTER TABLE "wa_chats" ADD COLUMN IF NOT EXISTS "is_exited" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "wa_chats" ADD COLUMN IF NOT EXISTS "invite_link" TEXT;
CREATE INDEX IF NOT EXISTS "wa_chats_is_archived_idx" ON "wa_chats"("is_archived");

ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "media_key" TEXT;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "is_ephemeral" BOOLEAN;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "poll_info" JSONB;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "poll_results" JSONB;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "has_quoted_msg" BOOLEAN;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "is_forwarded" BOOLEAN;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "broadcast" BOOLEAN DEFAULT false;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "broadcast_id" TEXT;
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "mentioned_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "wa_messages" ADD COLUMN IF NOT EXISTS "device_type" TEXT;

ALTER TABLE "wa_message_flags" ADD COLUMN IF NOT EXISTS "reason" TEXT;
ALTER TABLE "wa_message_flags" ADD COLUMN IF NOT EXISTS "resolved_by" TEXT;
ALTER TABLE "wa_message_flags" ADD COLUMN IF NOT EXISTS "resolved_at" TIMESTAMPTZ(6);
ALTER TABLE "wa_message_flags" ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX IF NOT EXISTS "wa_message_flags_flag_type_idx" ON "wa_message_flags"("flag_type");

CREATE TABLE IF NOT EXISTS "wa_chat_members" (
  "id" TEXT NOT NULL,
  "chat_id" TEXT NOT NULL,
  "contact_id" TEXT NOT NULL,
  "contact_name" TEXT,
  "contact_color" TEXT,
  "contact_image" TEXT,
  "contact_image_ts" TIMESTAMPTZ(6),
  "is_admin" BOOLEAN NOT NULL DEFAULT false,
  "is_super_admin" BOOLEAN NOT NULL DEFAULT false,
  "is_internal" BOOLEAN,
  "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "left_at" TIMESTAMPTZ(6),
  CONSTRAINT "wa_chat_members_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wa_chat_members_chat_id_contact_id_key" ON "wa_chat_members"("chat_id", "contact_id");
CREATE INDEX IF NOT EXISTS "wa_chat_members_contact_id_idx" ON "wa_chat_members"("contact_id");

ALTER TABLE "wa_chat_members"
  ADD CONSTRAINT "wa_chat_members_chat_id_fkey"
  FOREIGN KEY ("chat_id") REFERENCES "wa_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_message_attachments" (
  "id" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "filename" TEXT,
  "mimetype" TEXT,
  "filesize" INTEGER,
  "media_url" TEXT,
  "thumbnail_url" TEXT,
  "width" INTEGER,
  "height" INTEGER,
  "duration" INTEGER,
  "is_downloaded" BOOLEAN NOT NULL DEFAULT false,
  "local_path" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_message_attachments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wa_message_attachments_message_id_idx" ON "wa_message_attachments"("message_id");

ALTER TABLE "wa_message_attachments"
  ADD CONSTRAINT "wa_message_attachments_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "wa_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_chat_metadata" (
  "id" TEXT NOT NULL,
  "chat_id" TEXT NOT NULL,
  "custom_properties" JSONB,
  "hubspot_metadata" JSONB,
  "zohocrm_metadata" JSONB,
  "zohodesk_metadata" JSONB,
  "freshdesk_metadata" JSONB,
  "snooze_metadata" JSONB,
  "ai_metadata" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_chat_metadata_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wa_chat_metadata_chat_id_key" ON "wa_chat_metadata"("chat_id");

ALTER TABLE "wa_chat_metadata"
  ADD CONSTRAINT "wa_chat_metadata_chat_id_fkey"
  FOREIGN KEY ("chat_id") REFERENCES "wa_chats"("chat_id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_message_payloads" (
  "id" TEXT NOT NULL,
  "message_id" TEXT NOT NULL,
  "raw_payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_message_payloads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wa_message_payloads_message_id_key" ON "wa_message_payloads"("message_id");

ALTER TABLE "wa_message_payloads"
  ADD CONSTRAINT "wa_message_payloads_message_id_fkey"
  FOREIGN KEY ("message_id") REFERENCES "wa_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "wa_chat_payloads" (
  "id" TEXT NOT NULL,
  "chat_id" TEXT NOT NULL,
  "raw_payload" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "wa_chat_payloads_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wa_chat_payloads_chat_id_key" ON "wa_chat_payloads"("chat_id");

ALTER TABLE "wa_chat_payloads"
  ADD CONSTRAINT "wa_chat_payloads_chat_id_fkey"
  FOREIGN KEY ("chat_id") REFERENCES "wa_chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;
