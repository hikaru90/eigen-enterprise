-- Skills: how a kind of work is done, written down for the assistant and the AI co-workers
-- (src/lib/server/skills, Settings → Skills). audience: 'private' = its author's own, 'proposed' = the
-- author suggests it to the company (owner and admins read it), 'company' = everyone uses it.
-- review: the text came from the AI or from outside and no person has read and switched it on yet.
CREATE TABLE IF NOT EXISTS "skill" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"when_to_use" text NOT NULL,
	"instructions" text NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_url" text,
	"license" text,
	"audience" text DEFAULT 'private' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"review" boolean DEFAULT false NOT NULL,
	"always_use" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_audience_check" CHECK ("audience" IN ('private', 'proposed', 'company')),
	CONSTRAINT "skill_review_check" CHECK (NOT ("enabled" AND "review"))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_user_idx" ON "skill" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "skill_audience_idx" ON "skill" ("audience");
--> statement-breakpoint
-- Private from the first deploy on, before enable_rls.sql runs again (keep identical).
ALTER TABLE "skill" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "skill" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS skill_read ON "skill";
--> statement-breakpoint
CREATE POLICY skill_read ON "skill"
  FOR SELECT
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR (audience = 'company' AND coalesce(current_setting('app.current_user_id', true), '') <> '')
    OR (audience = 'proposed' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  );
--> statement-breakpoint
DROP POLICY IF EXISTS skill_add ON "skill";
--> statement-breakpoint
CREATE POLICY skill_add ON "skill"
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true) AND audience = 'private');
--> statement-breakpoint
DROP POLICY IF EXISTS skill_change ON "skill";
--> statement-breakpoint
CREATE POLICY skill_change ON "skill"
  FOR UPDATE
  USING (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR (audience <> 'private' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  )
  WITH CHECK (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
--> statement-breakpoint
DROP POLICY IF EXISTS skill_delete ON "skill";
--> statement-breakpoint
CREATE POLICY skill_delete ON "skill"
  FOR DELETE
  USING (
    (user_id = current_setting('app.current_user_id', true) AND audience <> 'company')
    OR (audience = 'company' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
  );
