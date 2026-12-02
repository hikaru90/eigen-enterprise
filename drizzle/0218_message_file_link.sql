-- Contribute 80e2808a: a message can share any Drive file as a link (an in-app card).
-- Unlike an attachment it was not uploaded into the conversation's folder, so who may
-- open it stays the Drive's; link = true marks such a row.
ALTER TABLE "message_attachments" ADD COLUMN IF NOT EXISTS "link" boolean DEFAULT false NOT NULL;
