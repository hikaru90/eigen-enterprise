-- The company wiki (plan/phase-brain-wiki.md §3.2, W3): pages the brain compiles from company-audience
-- intake items (brain_item), their append-only revisions, section citations, the append-only log and
-- the versioned conventions page (schema). For the brain only; no app page reads it.
CREATE TABLE IF NOT EXISTS "brain_wiki_page" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "slug" text NOT NULL,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "index_line" text NOT NULL,
  "body" text NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "entity_key" text,
  "source_count" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_wiki_page_slug_uidx" ON "brain_wiki_page" ("slug");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_wiki_page_entity_uidx" ON "brain_wiki_page" ("entity_key") WHERE "entity_key" IS NOT NULL AND "deleted_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_wiki_revision" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "page_id" uuid NOT NULL REFERENCES "brain_wiki_page"("id") ON DELETE RESTRICT,
  "version" integer NOT NULL,
  "title" text NOT NULL,
  "index_line" text NOT NULL,
  "body" text NOT NULL,
  "deleted" boolean NOT NULL DEFAULT false,
  "cause" text NOT NULL,
  "brain_item_id" uuid,
  "brain_item_version" bigint,
  "run_id" uuid NOT NULL,
  "cost_usd" double precision,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_wiki_revision_page_version_uidx" ON "brain_wiki_revision" ("page_id", "version");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_wiki_revision_run_idx" ON "brain_wiki_revision" ("run_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_wiki_citation" (
  "page_id" uuid NOT NULL REFERENCES "brain_wiki_page"("id") ON DELETE CASCADE,
  "anchor" text NOT NULL,
  "brain_item_id" uuid NOT NULL REFERENCES "brain_item"("id") ON DELETE CASCADE,
  "item_version" bigint NOT NULL,
  CONSTRAINT "brain_wiki_citation_pk" PRIMARY KEY ("page_id", "anchor", "brain_item_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_wiki_citation_item_idx" ON "brain_wiki_citation" ("brain_item_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_wiki_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "at" timestamp with time zone NOT NULL DEFAULT now(),
  "op" text NOT NULL,
  "subject" text NOT NULL,
  "detail" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_wiki_log_at_idx" ON "brain_wiki_log" ("at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_wiki_schema" (
  "version" integer PRIMARY KEY,
  "body" text NOT NULL,
  "set_by" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): every signed-in member may read the wiki (through the brain
-- or the CLI): only company-audience content ever feeds it. No write policy: only the compiler and
-- the admin tools write, through the admin pool.
ALTER TABLE "brain_wiki_page" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_page" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_page_member_read ON brain_wiki_page;
--> statement-breakpoint
CREATE POLICY brain_wiki_page_member_read ON brain_wiki_page FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_wiki_revision" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_revision" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_revision_member_read ON brain_wiki_revision;
--> statement-breakpoint
CREATE POLICY brain_wiki_revision_member_read ON brain_wiki_revision FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_wiki_citation" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_citation" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_citation_member_read ON brain_wiki_citation;
--> statement-breakpoint
CREATE POLICY brain_wiki_citation_member_read ON brain_wiki_citation FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_wiki_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_log" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_log_member_read ON brain_wiki_log;
--> statement-breakpoint
CREATE POLICY brain_wiki_log_member_read ON brain_wiki_log FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_wiki_schema" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_wiki_schema" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_wiki_schema_member_read ON brain_wiki_schema;
--> statement-breakpoint
CREATE POLICY brain_wiki_schema_member_read ON brain_wiki_schema FOR SELECT USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
