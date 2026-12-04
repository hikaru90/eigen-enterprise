-- Calendar sync with Google Calendar and Microsoft 365 (plan/calendar.md K5/K6, round 5 W4).
-- A member connects their own calendar (OAuth, tokens sealed with a key derived from
-- TENANT_MASTER_KEY); events are pulled incrementally (Google syncToken, Graph delta link) and
-- local changes pushed through an outbox. Only adds.
CREATE TABLE IF NOT EXISTS "calendar_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" text NOT NULL,
	"provider" text NOT NULL,
	"account_email" text,
	"refresh_token_sealed" text NOT NULL,
	"access_token_sealed" text,
	"access_expires_at" timestamp with time zone,
	"sync_cursor" text,
	"status" text DEFAULT 'active' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"push_channel_id" text,
	"push_channel_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_connections_member_provider_uniq" ON "calendar_connections" ("member_id", "provider");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "calendar_oauth_states" (
	"state" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"provider" text NOT NULL,
	"code_verifier" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "calendar_sync_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL REFERENCES "calendar_connections"("id") ON DELETE CASCADE,
	"event_id" uuid NOT NULL,
	"op" text NOT NULL,
	"external_id" text,
	"etag" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calendar_sync_outbox_connection_idx" ON "calendar_sync_outbox" ("connection_id", "created_at");
--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN IF NOT EXISTS "sync_connection_id" uuid REFERENCES "calendar_connections"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN IF NOT EXISTS "sync_external_id" text;
--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN IF NOT EXISTS "sync_etag" text;
--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN IF NOT EXISTS "sync_remote_updated_at" timestamp with time zone;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_events_sync_uniq" ON "calendar_events" ("sync_connection_id", "sync_external_id") WHERE "sync_external_id" IS NOT NULL;
