-- The brain's intake spine (plan/phase-brain-wiki.md W1): the newest version of every item a module
-- reports (src/lib/server/brain/intake/types.ts) plus each compiler's queue over it (graph, wiki).
CREATE TABLE IF NOT EXISTS "brain_item" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "source_module" text NOT NULL,
  "source_kind" text NOT NULL,
  "source_id" text NOT NULL,
  "version" bigint NOT NULL,
  "owner_user_id" text,
  "audience" jsonb NOT NULL,
  "title" text NOT NULL,
  "text" text NOT NULL,
  "occurred_at" timestamp with time zone NOT NULL,
  "ref" text NOT NULL,
  "entity_hints" jsonb,
  "deleted_at" timestamp with time zone,
  "meta_level" text,
  "meta_level_version" bigint,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_item_source_uidx" ON "brain_item" ("source_module", "source_kind", "source_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_item_owner_idx" ON "brain_item" ("owner_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brain_item_consumer_state" (
  "item_id" uuid NOT NULL REFERENCES "brain_item"("id") ON DELETE CASCADE,
  "consumer" text NOT NULL,
  "processed_version" bigint,
  "status" text NOT NULL DEFAULT 'pending',
  "error" text,
  "attempts" integer NOT NULL DEFAULT 0,
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "brain_item_consumer_state_pk" PRIMARY KEY ("item_id", "consumer")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_item_consumer_state_queue_idx" ON "brain_item_consumer_state" ("consumer", "status", "updated_at");
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): a member reads an item only when its audience admits them
-- (company: every signed-in member; members: the listed people and the owner; owner: the owner).
-- No write policy: only the kernel's intake writes (the admin pool). The consumer queues are the
-- compilers' alone (admin pool), no member reads them.
ALTER TABLE "brain_item" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_item" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_item_audience_read ON brain_item;
--> statement-breakpoint
CREATE POLICY brain_item_audience_read ON brain_item
  FOR SELECT
  USING (
    coalesce(current_setting('app.current_user_id', true), '') <> ''
    AND (
      audience->>'kind' = 'company'
      OR owner_user_id = current_setting('app.current_user_id', true)
      OR (audience->>'kind' = 'members' AND (audience->'userIds') ? current_setting('app.current_user_id', true))
    )
  );
--> statement-breakpoint
ALTER TABLE "brain_item_consumer_state" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_item_consumer_state" FORCE ROW LEVEL SECURITY;
