-- On its own AI key a company chooses any model for each category (owner, 2026-12-22). Most
-- text-to-speech models need a voice named with every request, so the company chooses that too.
ALTER TABLE "company_ai" ADD COLUMN IF NOT EXISTS "tts_voice" text;
