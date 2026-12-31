-- What the AI co-workers learned joins the skills (src/lib/server/skills/learned.ts), and every skill keeps
-- its earlier texts.
-- learned: a co-worker wrote it down after a finished job. coworkers_only: the co-workers work by it, though no
-- person has read it yet; nobody's assistant does. written_by: whose words the current text is.
ALTER TABLE "skill" ADD COLUMN IF NOT EXISTS "learned" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "skill" ADD COLUMN IF NOT EXISTS "coworkers_only" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "skill" ADD COLUMN IF NOT EXISTS "version" integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "skill" ADD COLUMN IF NOT EXISTS "written_by" text DEFAULT 'person' NOT NULL;
--> statement-breakpoint
UPDATE "skill" SET "written_by" = CASE WHEN "source_url" IS NOT NULL THEN 'link' ELSE 'assistant' END WHERE "source_url" IS NOT NULL OR "review";
--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_written_by_check" CHECK ("written_by" IN ('person', 'assistant', 'link', 'coworker'));
--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_coworkers_only_check" CHECK (NOT "coworkers_only" OR ("learned" AND "audience" = 'company' AND NOT "enabled"));
--> statement-breakpoint
-- Earlier texts only; the current one is in "skill". audience: who the skill was for while this text was in it,
-- so that what somebody wrote for themself stays theirs after they share the skill.
CREATE TABLE IF NOT EXISTS "skill_version" (
	"skill_id" uuid NOT NULL REFERENCES "skill"("id") ON DELETE CASCADE,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"when_to_use" text NOT NULL,
	"instructions" text NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"written_by" text NOT NULL,
	"audience" text NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("skill_id", "number"),
	CONSTRAINT "skill_version_audience_check" CHECK ("audience" IN ('private', 'proposed', 'company')),
	CONSTRAINT "skill_version_written_by_check" CHECK ("written_by" IN ('person', 'assistant', 'link', 'coworker'))
);
--> statement-breakpoint
-- Private from the first deploy on, before enable_rls.sql runs again (keep identical).
-- A co-worker adds and improves learned ones, always unread; never one a person wrote or switched off.
DROP POLICY IF EXISTS skill_learn_add ON "skill";
--> statement-breakpoint
CREATE POLICY skill_learn_add ON "skill"
  FOR INSERT
  WITH CHECK (
    user_id = current_setting('app.current_user_id', true) AND learned AND coworkers_only AND review AND written_by = 'coworker'
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  );
--> statement-breakpoint
DROP POLICY IF EXISTS skill_learn_change ON "skill";
--> statement-breakpoint
CREATE POLICY skill_learn_change ON "skill"
  FOR UPDATE
  USING (
    learned AND audience = 'company' AND written_by <> 'person' AND (enabled OR coworkers_only)
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  )
  WITH CHECK (
    learned AND coworkers_only AND review AND written_by = 'coworker'
    AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker')
  );
--> statement-breakpoint
ALTER TABLE "skill_version" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "skill_version" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- The skill's own row security holds inside these: only skills this person may read count.
DROP POLICY IF EXISTS skill_version_read ON "skill_version";
--> statement-breakpoint
CREATE POLICY skill_version_read ON "skill_version"
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM "skill" s
      WHERE s.id = skill_id AND (
        s.user_id = current_setting('app.current_user_id', true)
        OR skill_version.audience = 'company'
        OR (skill_version.audience = 'proposed' AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin')))
      )
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS skill_version_add ON "skill_version";
--> statement-breakpoint
CREATE POLICY skill_version_add ON "skill_version"
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "skill" s
      WHERE s.id = skill_id AND (
        (s.user_id = current_setting('app.current_user_id', true) AND s.audience <> 'company')
        OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
        OR (s.learned AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.kind = 'coworker'))
      )
    )
  );
