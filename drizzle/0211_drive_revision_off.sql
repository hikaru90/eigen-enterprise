-- Keeping revisions can be switched off per file (Contribute d046cd3f): a row = off.
CREATE TABLE IF NOT EXISTS "drive_revision_off" (
	"file_id" text PRIMARY KEY NOT NULL REFERENCES "drive_file"("id") ON DELETE CASCADE,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone NOT NULL
);
