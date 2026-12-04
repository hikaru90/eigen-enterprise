-- Round 6 X7: the brain intake claims items with a lease (several workers at once, no item twice)
-- and records each compiler pass (brain.intake_status reports the rate and why a pass stopped early).
ALTER TABLE "brain_item_consumer_state" ADD COLUMN IF NOT EXISTS "claimed_until" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_intake_pass" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "consumer" text NOT NULL,
  "started_at" timestamp with time zone NOT NULL,
  "finished_at" timestamp with time zone NOT NULL,
  "claimed" integer NOT NULL,
  "processed" integer NOT NULL,
  "failed" integer NOT NULL,
  "released" integer NOT NULL,
  "concurrency" integer NOT NULL,
  "stopped_by" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_intake_pass_consumer_idx" ON "brain_intake_pass" ("consumer", "finished_at");
--> statement-breakpoint
ALTER TABLE "brain_intake_pass" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_intake_pass" FORCE ROW LEVEL SECURITY;
