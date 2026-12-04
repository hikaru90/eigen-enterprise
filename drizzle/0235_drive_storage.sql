-- Where Drive keeps its bytes (round 5 W5, plan/phase-drive-storage.md): one row, 'drive'. No row
-- (or backend 'local') = blobs on the server's disk, the default. 's3' = new blobs go to an
-- S3-compatible bucket (AWS S3, Hetzner, R2, MinIO via endpoint); reads look in the bucket, then
-- on disk, while the copy job (copy_*) moves the disk blobs over. secret_sealed is the secret
-- access key sealed with a key derived from TENANT_MASTER_KEY; it is never returned or logged.
-- Company-level table (no RLS), like recap_company_settings.
CREATE TABLE IF NOT EXISTS "drive_storage" (
	"id" text PRIMARY KEY DEFAULT 'drive' NOT NULL,
	"backend" text DEFAULT 'local' NOT NULL,
	"bucket" text,
	"region" text,
	"endpoint" text,
	"prefix" text DEFAULT '' NOT NULL,
	"path_style" boolean DEFAULT false NOT NULL,
	"access_key_id" text,
	"secret_sealed" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"copy_state" text DEFAULT 'idle' NOT NULL,
	"copy_total" integer DEFAULT 0 NOT NULL,
	"copy_copied" integer DEFAULT 0 NOT NULL,
	"copy_skipped" integer DEFAULT 0 NOT NULL,
	"copy_failed" integer DEFAULT 0 NOT NULL,
	"copy_error" text,
	"copy_started_at" timestamp with time zone,
	"copy_finished_at" timestamp with time zone,
	CONSTRAINT "drive_storage_one_row" CHECK ("id" = 'drive'),
	CONSTRAINT "drive_storage_backend_check" CHECK ("backend" IN ('local', 's3')),
	CONSTRAINT "drive_storage_copy_state_check" CHECK ("copy_state" IN ('idle', 'running', 'done', 'failed')),
	CONSTRAINT "drive_storage_s3_complete" CHECK ("backend" <> 's3' OR ("bucket" IS NOT NULL AND "region" IS NOT NULL AND "access_key_id" IS NOT NULL AND "secret_sealed" IS NOT NULL))
);
