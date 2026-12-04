CREATE TABLE IF NOT EXISTS "drive_new_folder_suggestion" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"file_ids" text[] NOT NULL,
	"status" text NOT NULL,
	"folder_id" text REFERENCES "drive_folder"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "drive_new_folder_suggestion_status_check" CHECK ("status" in ('pending', 'accepted', 'dismissed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drive_new_folder_suggestion_owner_idx" ON "drive_new_folder_suggestion" ("owner_id", "status");
