-- Store what happened, word it when someone reads it: a stored fact is a message key plus its
-- structured params (src/lib/i18n/stored-fact.ts), worded in the reader's language at read time.
-- The English text columns stay (older readers, rows written before this); add-only.
ALTER TABLE "mail_campaigns" ADD COLUMN IF NOT EXISTS "paused_reason_fact" jsonb;
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "error_fact" jsonb;
ALTER TABLE "mail_domains" ADD COLUMN IF NOT EXISTS "error_facts" jsonb;
ALTER TABLE "decision_log" ADD COLUMN IF NOT EXISTS "question_fact" jsonb;
-- Old rows are not rewritten: none of these sentences was built only from data still on its row
-- (the SES error type, the campaign's failure count and the handover title were never stored), so
-- they keep showing their stored text. A domain still being verified gets its facts on its next check.
