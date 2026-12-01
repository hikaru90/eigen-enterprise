CREATE TABLE IF NOT EXISTS "drive_folder_suggestion" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"file_id" text NOT NULL REFERENCES "drive_file"("id") ON DELETE CASCADE,
	"folder_id" text NOT NULL REFERENCES "drive_folder"("id") ON DELETE CASCADE,
	"decision_id" text NOT NULL,
	"confidence" double precision NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "drive_folder_suggestion_status_check" CHECK ("status" in ('pending', 'accepted', 'dismissed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drive_folder_suggestion_owner_idx" ON "drive_folder_suggestion" ("owner_id", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "drive_folder_suggestion_pending_uq" ON "drive_folder_suggestion" ("owner_id", "file_id") WHERE "status" = 'pending';
