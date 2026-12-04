-- Round 6 X8: the company brain's background dedupe. One row per pair of live entities the dedupe
-- job looked at (entity_a < entity_b), so a pair is asked once: merged (Jev was sure, or a person
-- said merge), different (remembered, never asked again), waiting (a Needs-you question).
CREATE TABLE IF NOT EXISTS "brain_dedupe_pair" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "entity_a" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "entity_b" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "distance" real NOT NULL,
  "status" text NOT NULL,
  "decision_id" text,
  "decided_by" text,
  "merged_into" uuid REFERENCES "brain_entity"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "brain_dedupe_pair_order" CHECK ("entity_a" < "entity_b")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_dedupe_pair_uidx" ON "brain_dedupe_pair" ("entity_a", "entity_b");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_dedupe_pair_status_idx" ON "brain_dedupe_pair" ("status");
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical). Only the dedupe job (admin pool) writes or reads.
ALTER TABLE "brain_dedupe_pair" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_dedupe_pair" FORCE ROW LEVEL SECURITY;
