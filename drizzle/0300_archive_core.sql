-- Archive core (plan/phase-business-ledger.md A1, GoBD): the kernel's revision-proof document
-- archive. Actors are jsonb snapshots {id,kind,name}, no FK to user or module tables (C8).
-- Bytes, metadata versions, renditions and links are append-only; documents, holds and counters
-- can change only in the ways the service allows (status/version/retain_until, release, counter),
-- and none of them can be deleted.
CREATE TABLE IF NOT EXISTS "archive_blobs" (
	"sha256" text PRIMARY KEY NOT NULL,
	"size" bigint NOT NULL,
	"mime" text NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"original_sha256" text NOT NULL REFERENCES "archive_blobs"("sha256"),
	"filename" text NOT NULL,
	"mime" text NOT NULL,
	"size" bigint NOT NULL,
	"source" jsonb NOT NULL,
	"retention_class" text NOT NULL,
	"received_at" timestamptz NOT NULL,
	"document_date" date,
	"retain_until" date NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"void_reason" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" jsonb NOT NULL,
	CONSTRAINT "archive_documents_number_unique" UNIQUE ("number"),
	CONSTRAINT "archive_documents_status_check" CHECK ("status" IN ('active', 'voided'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_documents_status_retain_idx" ON "archive_documents" ("status", "retain_until");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_documents_sha_idx" ON "archive_documents" ("original_sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_documents_created_idx" ON "archive_documents" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_metadata_versions" (
	"document_id" uuid NOT NULL REFERENCES "archive_documents"("id"),
	"version" integer NOT NULL,
	"at" timestamptz DEFAULT now() NOT NULL,
	"actor" jsonb NOT NULL,
	"reason" text NOT NULL,
	"retention_class" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"evidence" jsonb,
	CONSTRAINT "archive_metadata_versions_pkey" PRIMARY KEY ("document_id", "version")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_renditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL REFERENCES "archive_documents"("id"),
	"kind" text NOT NULL,
	"sha256" text NOT NULL REFERENCES "archive_blobs"("sha256"),
	"mime" text NOT NULL,
	"filename" text NOT NULL,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"actor" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_renditions_document_idx" ON "archive_renditions" ("document_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL REFERENCES "archive_documents"("id"),
	"to_ref" text NOT NULL,
	"relation" text NOT NULL,
	"at" timestamptz DEFAULT now() NOT NULL,
	"actor" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "archive_links_document_idx" ON "archive_links" ("document_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"fiscal_year" integer,
	"document_ids" uuid[],
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" jsonb NOT NULL,
	"released_at" timestamptz,
	"released_by" jsonb,
	"release_reason" text,
	CONSTRAINT "archive_holds_scope_check" CHECK (("fiscal_year" IS NULL) <> ("document_ids" IS NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "archive_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"financial_institution" boolean DEFAULT false NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "archive_settings_singleton" CHECK ("id" = 1)
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION archive_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION '% is append-only (GoBD, § 146 (4) AO)', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION archive_no_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION '% rows cannot be deleted (GoBD, § 146 (4) AO)', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['archive_blobs', 'archive_metadata_versions', 'archive_renditions', 'archive_links'] LOOP
		EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION archive_append_only()', t || '_no_update_delete', t);
		EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION archive_append_only()', t || '_no_truncate', t);
	END LOOP;
	FOREACH t IN ARRAY ARRAY['archive_documents', 'archive_holds', 'archive_counters'] LOOP
		EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION archive_no_delete()', t || '_no_delete', t);
		EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION archive_no_delete()', t || '_no_truncate', t);
	END LOOP;
	IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'eigen_app') THEN
		REVOKE UPDATE, DELETE, TRUNCATE ON "archive_blobs", "archive_metadata_versions", "archive_renditions", "archive_links" FROM eigen_app;
		REVOKE DELETE, TRUNCATE ON "archive_documents", "archive_holds", "archive_counters" FROM eigen_app;
	END IF;
END
$$;
