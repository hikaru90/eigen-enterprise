-- A voice message shows a summary of its transcript (the body) by default: written after posting,
-- in the message's language. NULL = none (short transcripts, older messages, not written yet).
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "voice_summary" text;
