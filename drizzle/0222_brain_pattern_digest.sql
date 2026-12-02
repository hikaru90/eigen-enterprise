-- Brain patterns (wishes 2026-12-03 stream M, ported from eigenMesh Patterns): what the brain
-- noticed across one person's recent thoughts, one row per person per UTC day, written by one
-- judge call (memory.patterns). The payload holds the person's own thought summaries and is
-- sealed with their key. Private to the person: row-level security on user_id.
CREATE TABLE IF NOT EXISTS "brain_pattern_digest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"day" text NOT NULL,
	"payload_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_pattern_digest_user_day_uq" ON "brain_pattern_digest" ("user_id", "day");
--> statement-breakpoint
ALTER TABLE "brain_pattern_digest" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_pattern_digest" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_pattern_digest_isolation ON "brain_pattern_digest";
--> statement-breakpoint
CREATE POLICY brain_pattern_digest_isolation ON "brain_pattern_digest"
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
