-- WhatsApp Baileys Engine & Chat Persistence Tables (idempotent statement-per-semicolon for migrate-prod.ts)

CREATE TABLE IF NOT EXISTS "wa_orgs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "name" TEXT NOT NULL,
    "api_key" TEXT NOT NULL,
    "rails_webhook_url" TEXT,
    "rails_webhook_secret" TEXT,
    "webhook_signing_key" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "phone_limit" INTEGER NOT NULL DEFAULT 10,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_orgs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_orgs_user_id_key" ON "wa_orgs"("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "wa_orgs_api_key_key" ON "wa_orgs"("api_key");

CREATE TABLE IF NOT EXISTS "wa_auth_states" (
    "phone_id" TEXT NOT NULL,
    "key_name" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_auth_states_pkey" PRIMARY KEY ("phone_id","key_name")
);
CREATE INDEX IF NOT EXISTS "wa_auth_states_phone_id_idx" ON "wa_auth_states"("phone_id");

CREATE TABLE IF NOT EXISTS "wa_phones" (
    "phone_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "org_phone" TEXT,
    "wa_state" TEXT NOT NULL DEFAULT 'DISCONNECTED',
    "is_ready" BOOLEAN NOT NULL DEFAULT false,
    "is_browser_open" BOOLEAN NOT NULL DEFAULT true,
    "qr_code" TEXT,
    "connected_at" TIMESTAMP(3),
    "disconnected_at" TIMESTAMP(3),
    "display_name" TEXT,
    "phone_label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_phones_pkey" PRIMARY KEY ("phone_id")
);
CREATE INDEX IF NOT EXISTS "wa_phones_org_id_idx" ON "wa_phones"("org_id");
CREATE INDEX IF NOT EXISTS "wa_phones_org_phone_idx" ON "wa_phones"("org_phone");

CREATE TABLE IF NOT EXISTS "wa_chats" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "org_phone" TEXT NOT NULL,
    "chat_name" TEXT,
    "chat_type" TEXT NOT NULL DEFAULT 'user',
    "chat_image" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "is_muted" BOOLEAN NOT NULL DEFAULT false,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "closed_at" TIMESTAMP(3),
    "flag_count" INTEGER NOT NULL DEFAULT 0,
    "message_unread_count" INTEGER NOT NULL DEFAULT 0,
    "member_count" INTEGER,
    "assigned_to" TEXT,
    "chat_access" JSONB NOT NULL DEFAULT '{}',
    "ai_metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_chats_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_chats_chat_id_key" ON "wa_chats"("chat_id");
CREATE INDEX IF NOT EXISTS "wa_chats_org_id_idx" ON "wa_chats"("org_id");
CREATE INDEX IF NOT EXISTS "wa_chats_org_phone_idx" ON "wa_chats"("org_phone");
CREATE INDEX IF NOT EXISTS "wa_chats_updated_at_idx" ON "wa_chats"("updated_at");

CREATE TABLE IF NOT EXISTS "wa_messages" (
    "id" TEXT NOT NULL,
    "org_id" TEXT,
    "chat_id" TEXT NOT NULL,
    "unique_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "sender_phone" TEXT NOT NULL,
    "sender_name" TEXT,
    "org_phone" TEXT NOT NULL,
    "from_me" BOOLEAN NOT NULL DEFAULT false,
    "body" TEXT,
    "message_type" TEXT NOT NULL DEFAULT 'chat',
    "has_media" BOOLEAN,
    "media_path" TEXT,
    "duration" INTEGER,
    "ack" INTEGER NOT NULL DEFAULT 0,
    "is_deleted" BOOLEAN NOT NULL DEFAULT false,
    "is_starred" BOOLEAN NOT NULL DEFAULT false,
    "has_reaction" BOOLEAN NOT NULL DEFAULT false,
    "quoted_message_id" TEXT,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_messages_unique_id_key" ON "wa_messages"("unique_id");
CREATE UNIQUE INDEX IF NOT EXISTS "wa_messages_message_id_key" ON "wa_messages"("message_id");
CREATE INDEX IF NOT EXISTS "wa_messages_chat_id_idx" ON "wa_messages"("chat_id");
CREATE INDEX IF NOT EXISTS "wa_messages_org_id_idx" ON "wa_messages"("org_id");
CREATE INDEX IF NOT EXISTS "wa_messages_org_phone_idx" ON "wa_messages"("org_phone");
CREATE INDEX IF NOT EXISTS "wa_messages_timestamp_idx" ON "wa_messages"("timestamp");

CREATE TABLE IF NOT EXISTS "wa_message_deliveries" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "recipient_phone" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "delivered_at" TIMESTAMP(3),
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_message_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_message_deliveries_message_id_recipient_phone_key" ON "wa_message_deliveries"("message_id","recipient_phone");
CREATE INDEX IF NOT EXISTS "wa_message_deliveries_message_id_idx" ON "wa_message_deliveries"("message_id");

CREATE TABLE IF NOT EXISTS "wa_message_reactions" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "reacted_by_phone" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "reacted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_message_reactions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "wa_message_reactions_message_id_reacted_by_phone_emoji_key" ON "wa_message_reactions"("message_id","reacted_by_phone","emoji");

CREATE TABLE IF NOT EXISTS "wa_message_flags" (
    "id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "flag_type" TEXT NOT NULL,
    "notes" TEXT,
    "flagged_by" TEXT,
    "is_resolved" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_message_flags_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_message_flags_message_id_idx" ON "wa_message_flags"("message_id");

CREATE TABLE IF NOT EXISTS "wa_contacts" (
    "jid" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "org_phone" TEXT,
    "org_id" TEXT,
    "pushname" TEXT,
    "is_business" BOOLEAN,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_contacts_pkey" PRIMARY KEY ("jid")
);
CREATE INDEX IF NOT EXISTS "wa_contacts_phone_idx" ON "wa_contacts"("phone");
CREATE INDEX IF NOT EXISTS "wa_contacts_org_id_idx" ON "wa_contacts"("org_id");

CREATE TABLE IF NOT EXISTS "wa_labels" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#25D366',
    "scope" TEXT NOT NULL DEFAULT 'chat',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_labels_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_labels_org_id_idx" ON "wa_labels"("org_id");

CREATE TABLE IF NOT EXISTS "wa_chat_labels" (
    "chat_id" TEXT NOT NULL,
    "label_id" TEXT NOT NULL,
    "org_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_chat_labels_pkey" PRIMARY KEY ("chat_id","label_id")
);

CREATE TABLE IF NOT EXISTS "wa_webhooks" (
    "id" SERIAL NOT NULL,
    "org_id" TEXT,
    "url" TEXT NOT NULL,
    "secret" TEXT,
    "events" JSONB NOT NULL DEFAULT '[]',
    "phones" JSONB NOT NULL DEFAULT '["all"]',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_webhooks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_webhooks_org_id_idx" ON "wa_webhooks"("org_id");

CREATE TABLE IF NOT EXISTS "wa_webhook_retries" (
    "id" SERIAL NOT NULL,
    "webhook_id" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_retry" TIMESTAMP(3),
    "last_error" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_webhook_retries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "wa_tickets" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "chat_id" TEXT,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "priority" TEXT NOT NULL DEFAULT 'medium',
    "assigned_to" TEXT,
    "created_by" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_tickets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_tickets_org_id_idx" ON "wa_tickets"("org_id");

CREATE TABLE IF NOT EXISTS "wa_ai_configs" (
    "org_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "nickname" TEXT NOT NULL DEFAULT 'AI Assistant',
    "instructions" TEXT NOT NULL DEFAULT '',
    "archetype" TEXT NOT NULL DEFAULT 'professional',
    "activation" TEXT NOT NULL DEFAULT 'auto',
    "delay_seconds" INTEGER NOT NULL DEFAULT 2,
    "anthropic_key" TEXT,
    "model" TEXT NOT NULL DEFAULT 'claude-sonnet-4-6',
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_ai_configs_pkey" PRIMARY KEY ("org_id")
);

CREATE TABLE IF NOT EXISTS "wa_knowledge_base" (
    "context_id" TEXT NOT NULL,
    "org_id" TEXT,
    "type" TEXT NOT NULL DEFAULT 'faq',
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_knowledge_base_pkey" PRIMARY KEY ("context_id")
);
CREATE INDEX IF NOT EXISTS "wa_knowledge_base_org_id_idx" ON "wa_knowledge_base"("org_id");

CREATE TABLE IF NOT EXISTS "wa_scheduled_messages" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "org_phone" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "sent_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wa_scheduled_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "wa_scheduled_messages_status_idx" ON "wa_scheduled_messages"("status");
CREATE INDEX IF NOT EXISTS "wa_scheduled_messages_org_id_idx" ON "wa_scheduled_messages"("org_id");

ALTER TABLE "wa_phones" ADD CONSTRAINT "wa_phones_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_message_deliveries" ADD CONSTRAINT "wa_message_deliveries_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "wa_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_message_reactions" ADD CONSTRAINT "wa_message_reactions_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "wa_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_message_flags" ADD CONSTRAINT "wa_message_flags_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "wa_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_contacts" ADD CONSTRAINT "wa_contacts_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "wa_labels" ADD CONSTRAINT "wa_labels_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_chat_labels" ADD CONSTRAINT "wa_chat_labels_label_id_fkey" FOREIGN KEY ("label_id") REFERENCES "wa_labels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_webhooks" ADD CONSTRAINT "wa_webhooks_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_webhook_retries" ADD CONSTRAINT "wa_webhook_retries_webhook_id_fkey" FOREIGN KEY ("webhook_id") REFERENCES "wa_webhooks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_tickets" ADD CONSTRAINT "wa_tickets_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_ai_configs" ADD CONSTRAINT "wa_ai_configs_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_knowledge_base" ADD CONSTRAINT "wa_knowledge_base_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "wa_scheduled_messages" ADD CONSTRAINT "wa_scheduled_messages_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "wa_orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
