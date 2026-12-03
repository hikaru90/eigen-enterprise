-- The company graph (plan/phase-brain-wiki.md W2 + Appendix A): built from the brain's intake
-- (brain_item, 0227) by the graph compiler (src/lib/server/brain/graph/). New tables at company
-- scope; the per-person brain (thought, canonical_entity, …) is untouched.
-- Entities are visible to every member (that one exists is a camera-level fact); content, mentions
-- and activity carry `access_keys` (u:<user id> per reader, '*' = everyone) copied from the item's
-- audience, and every read filters on them before ranking (brainAccessCondition).
CREATE TABLE IF NOT EXISTS "brain_entity" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "kind" text NOT NULL,
  "canonical_key" text NOT NULL,
  "label" text NOT NULL,
  "embedding" vector(1536),
  "member_user_id" text,
  "merged_into" uuid REFERENCES "brain_entity"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_entity_kind_key_uidx" ON "brain_entity" ("kind", "canonical_key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_entity_member_uidx" ON "brain_entity" ("member_user_id") WHERE "member_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_entity_embedding_hnsw_idx" ON "brain_entity" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_entity_alias" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "entity_id" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "alias_key" text NOT NULL,
  "label" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_entity_alias_kind_key_uidx" ON "brain_entity_alias" ("kind", "alias_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_entity_alias_entity_idx" ON "brain_entity_alias" ("entity_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_resolution_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "item_id" uuid REFERENCES "brain_item"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "mention_key" text NOT NULL,
  "entity_id" uuid REFERENCES "brain_entity"("id") ON DELETE SET NULL,
  "method" text NOT NULL,
  "candidate_ids" uuid[] NOT NULL DEFAULT '{}',
  "decision_ids" text[] NOT NULL DEFAULT '{}',
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_resolution_log_entity_idx" ON "brain_resolution_log" ("entity_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_content" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "item_id" uuid NOT NULL REFERENCES "brain_item"("id") ON DELETE CASCADE,
  "item_version" bigint NOT NULL,
  "source_module" text NOT NULL,
  "source_kind" text NOT NULL,
  "source_id" text NOT NULL,
  "ref" text NOT NULL,
  "owner_user_id" text,
  "audience" jsonb NOT NULL,
  "sealed_text" text NOT NULL,
  "embedding" vector(1536) NOT NULL,
  "tsv" tsvector NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "access_keys" text[] NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_content_item_uidx" ON "brain_content" ("item_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_content_access_gin_idx" ON "brain_content" USING gin ("access_keys");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_content_tsv_gin_idx" ON "brain_content" USING gin ("tsv");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_content_embedding_hnsw_idx" ON "brain_content" USING hnsw ("embedding" vector_cosine_ops);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_content_entity" (
  "content_id" uuid NOT NULL REFERENCES "brain_content"("id") ON DELETE CASCADE,
  "entity_id" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "access_keys" text[] NOT NULL,
  CONSTRAINT "brain_content_entity_pk" PRIMARY KEY ("content_id", "entity_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_content_entity_entity_idx" ON "brain_content_entity" ("entity_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_content_entity_access_gin_idx" ON "brain_content_entity" USING gin ("access_keys");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_activity" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "actor_entity_id" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "verb" text NOT NULL,
  "object_entity_id" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "content_id" uuid NOT NULL REFERENCES "brain_content"("id") ON DELETE CASCADE,
  "at" timestamp with time zone NOT NULL,
  "access_keys" text[] NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_activity_content_idx" ON "brain_activity" ("content_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_activity_actor_idx" ON "brain_activity" ("actor_entity_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_activity_object_idx" ON "brain_activity" ("object_entity_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_activity_access_gin_idx" ON "brain_activity" USING gin ("access_keys");
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical). Only the graph compiler (admin pool) writes.
ALTER TABLE "brain_entity" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_entity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_entity_member_read ON brain_entity;
--> statement-breakpoint
CREATE POLICY brain_entity_member_read ON brain_entity
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_entity_alias" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_entity_alias" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_entity_alias_member_read ON brain_entity_alias;
--> statement-breakpoint
CREATE POLICY brain_entity_alias_member_read ON brain_entity_alias
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
--> statement-breakpoint
ALTER TABLE "brain_resolution_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_resolution_log" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_content" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_content" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_content_access_read ON brain_content;
--> statement-breakpoint
CREATE POLICY brain_content_access_read ON brain_content
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );
--> statement-breakpoint
ALTER TABLE "brain_content_entity" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_content_entity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_content_entity_access_read ON brain_content_entity;
--> statement-breakpoint
CREATE POLICY brain_content_entity_access_read ON brain_content_entity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );
--> statement-breakpoint
ALTER TABLE "brain_activity" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_activity" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_activity_access_read ON brain_activity;
--> statement-breakpoint
CREATE POLICY brain_activity_access_read ON brain_activity
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND access_keys && ARRAY['u:' || current_setting('app.current_user_id', true), '*']
  );
--> statement-breakpoint
-- The AGE projection of the company graph (plan/phase-brain-wiki.md Appendix A): its own graph,
-- written only by the graph compiler; Postgres above stays the source of truth.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'company_brain') THEN
    PERFORM ag_catalog.create_graph('company_brain');
  END IF;
END $$;
