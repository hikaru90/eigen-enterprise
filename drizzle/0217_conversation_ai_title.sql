-- Wish 7cab338c: a chat is named after what it contains. The model writes the
-- name (after the first exchange and after each compaction) into ai_title.
-- user_title, the name a member gave by hand, always wins and is never
-- overwritten (the write is guarded on user_title IS NULL).
ALTER TABLE "durable_conversations" ADD COLUMN IF NOT EXISTS "ai_title" text;
