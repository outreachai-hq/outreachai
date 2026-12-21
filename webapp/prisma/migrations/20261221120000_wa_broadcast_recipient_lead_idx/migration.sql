-- Automate Agent looks up WhatsApp delivery per lead.
CREATE INDEX IF NOT EXISTS "wa_broadcast_recipients_lead_id_idx" ON "wa_broadcast_recipients"("lead_id");
