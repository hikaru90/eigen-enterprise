-- Wish 49a4c24a: a message written by AI (the brain acting for its author, or an
-- AI co-worker) records who actually wrote it, from the principal at post time,
-- so the chat discloses "Sent by AI". Null = the author typed it.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "sent_by" jsonb;
