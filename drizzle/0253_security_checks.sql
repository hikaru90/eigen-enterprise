-- Settings → Security: read-only checks of this company's own install. One row per check with its
-- last result, since when a finding is open, an admin's "that's on purpose" and what admins were
-- already told about; the history of what appeared and was resolved; one row for the daily run.
-- Company-level (no RLS), like company_join and release_notices: only the admin tools
-- (security.*) and the admins' dashboard and bell read them. No secrets, no message content.
CREATE TABLE IF NOT EXISTS "security_check" (
	"check_id" text PRIMARY KEY NOT NULL,
	"status" text NOT NULL,
	"code" text NOT NULL,
	"params" jsonb NOT NULL,
	"items" jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"open_status" text,
	"open_keys" text[] DEFAULT '{}' NOT NULL,
	"open_since" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"accepted_by" text,
	"accepted_note" text,
	"notified_keys" text[] DEFAULT '{}' NOT NULL,
	"notified_at" timestamp with time zone,
	CONSTRAINT "security_check_status_check" CHECK ("status" in ('ok', 'attention', 'critical', 'unknown')),
	CONSTRAINT "security_check_open_check" CHECK ("open_status" is null or "open_status" in ('attention', 'critical')),
	CONSTRAINT "security_check_accepted_check" CHECK ("accepted_at" is null or ("accepted_by" is not null and "accepted_note" is not null and "open_status" is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"check_id" text NOT NULL,
	"event" text NOT NULL,
	"status" text NOT NULL,
	"by_user" text,
	"note" text,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "security_history_event_check" CHECK ("event" in ('appeared', 'worse', 'changed', 'resolved', 'accepted', 'accept_undone')),
	CONSTRAINT "security_history_status_check" CHECK ("status" in ('attention', 'critical'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_history_at_idx" ON "security_history" ("at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "security_run" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"running_since" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "security_run_single" CHECK ("id" = 'company')
);
--> statement-breakpoint
INSERT INTO "security_run" ("id") VALUES ('company') ON CONFLICT DO NOTHING;
