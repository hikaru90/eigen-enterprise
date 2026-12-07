-- The company brain's dedupe asks no one any more: a pair it is not sure about stays apart (status
-- waiting) and is looked at again only when there is new evidence. What the last look saw:
-- names_seen = the known names of both entries, mentions_seen = the mentions of the less mentioned
-- one. NULL = last looked at before this release, by name only: looked at once more with evidence.
ALTER TABLE "brain_dedupe_pair" ADD COLUMN IF NOT EXISTS "names_seen" integer;
--> statement-breakpoint
ALTER TABLE "brain_dedupe_pair" ADD COLUMN IF NOT EXISTS "mentions_seen" integer;
--> statement-breakpoint
-- Open duplicate questions leave Needs you. Nothing was acted on, so they are observations; a question
-- a person already answered keeps its answer, and the next pass applies it.
UPDATE "decision_log" SET "outcome" = 'observed'
WHERE "kind" = 'brain.entity_duplicate' AND "outcome" = 'pending' AND "human_choice" IS NULL;
