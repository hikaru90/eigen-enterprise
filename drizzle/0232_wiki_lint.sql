-- The company wiki's lint and corrections (plan/phase-brain-wiki.md §4.3/§4.4, W5): slug aliases so
-- old [[links]] resolve after a person page's slug changes (a profile rename), and lint marks so the
-- nightly lint runs once per night and asks each gap question once. Page and revision text is sealed
-- at rest with the company key from W5 on (src/lib/server/brain/wiki/seal.ts); no column change.
CREATE TABLE IF NOT EXISTS "brain_wiki_alias" (
  "old_slug" text PRIMARY KEY,
  "slug" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_wiki_alias_slug_idx" ON "brain_wiki_alias" ("slug");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_wiki_lint_mark" (
  "mark" text PRIMARY KEY,
  "night" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): members read aliases (wiki reads resolve old slugs); lint
-- marks are the lint's own bookkeeping (admin pool only, no policy).
ALTER TABLE "brain_wiki_alias" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_alias" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_alias_member_read ON brain_wiki_alias;
--> statement-breakpoint
CREATE POLICY brain_wiki_alias_member_read ON brain_wiki_alias FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_wiki_lint_mark" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_lint_mark" FORCE ROW LEVEL SECURITY;
