-- Operator notices from eigenEnterprise Cloud (Contract C): only the operator's own server pulls them
-- (GET /api/ops/v1/notices with EE_DOMAINS_TOKEN, src/lib/server/cloud-notices/). One row per Cloud notice
-- (cloud_id unique: pulled twice, stored once); the bell shows the last 14 days to the owner and admins
-- (kind cloud), read marks stay in notification_reads. created_at is Cloud's; the newest is the pull's cursor.
-- Company-level (no RLS).
CREATE TABLE IF NOT EXISTS "cloud_notices" (
	"cloud_id" uuid PRIMARY KEY NOT NULL,
	"tone" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"href" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_notices_tone_check" CHECK ("tone" in ('good', 'problem'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cloud_notices_created_idx" ON "cloud_notices" ("created_at");
