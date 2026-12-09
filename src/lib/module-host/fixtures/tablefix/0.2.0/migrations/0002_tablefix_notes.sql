CREATE TABLE IF NOT EXISTS "notes" (
	"item_id" text NOT NULL REFERENCES "items" ("id"),
	"note" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN IF NOT EXISTS "label" text;
