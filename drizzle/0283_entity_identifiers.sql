-- Entity identifiers (plan/phase-crm.md C0, CRM groundwork): company-brain entities keyed by structure,
-- not by name — an `organisation` by its registrable web domain, a `person` by an email address
-- (normalised in src/lib/server/brain/graph/identifiers.ts). One identifier belongs to one entity; a
-- merge moves it to the survivor (store.ts mergeEntities). Expand only: a new table.
CREATE TABLE IF NOT EXISTS "brain_entity_identifier" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "entity_id" uuid NOT NULL REFERENCES "brain_entity"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "value" text NOT NULL,
  "source" text NOT NULL,
  "added_by" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "brain_entity_identifier_kind" CHECK ("kind" IN ('domain', 'email'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brain_entity_identifier_kind_value_uidx" ON "brain_entity_identifier" ("kind", "value");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brain_entity_identifier_entity_idx" ON "brain_entity_identifier" ("entity_id");
--> statement-breakpoint
-- A member's person entity is keyed by the member's own address (structure: the account's email).
-- New member entities get it when they are created (resolve.ts createMemberEntity). Before RLS is on.
INSERT INTO "brain_entity_identifier" ("entity_id", "kind", "value", "source")
SELECT e."id", 'email', lower(normalize(btrim(u."email"), NFKC)), 'member'
FROM "brain_entity" e
JOIN "user" u ON u."id" = e."member_user_id"
WHERE e."merged_into" IS NULL AND e."kind" = 'person' AND u."kind" = 'human' AND position('@' in u."email") > 1
ON CONFLICT ("kind", "value") DO NOTHING;
--> statement-breakpoint
-- RLS (enable_rls.sql; keep identical): every member reads them, like aliases; only the admin pool writes.
ALTER TABLE "brain_entity_identifier" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "brain_entity_identifier" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS brain_entity_identifier_member_read ON brain_entity_identifier;
--> statement-breakpoint
CREATE POLICY brain_entity_identifier_member_read ON brain_entity_identifier
  FOR SELECT
  USING (coalesce(current_setting('app.current_user_id', true), '') <> '');
