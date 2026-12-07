-- The work week (wish: the week view shows the work days) and calendar invitations by mail
-- (wish: a notification when an invitation arrives).
-- A person's switch between the work days (default) and all seven days.
ALTER TABLE "calendar_preferences" ADD COLUMN IF NOT EXISTS "full_week" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Which days the company works (one row; none = Monday to Friday). RFC 5545 weekday codes.
CREATE TABLE IF NOT EXISTS "calendar_company_settings" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"work_days" text[] NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_company_settings_one_check" CHECK ("id" = 'company'),
	CONSTRAINT "calendar_company_settings_days_check" CHECK (cardinality("work_days") BETWEEN 1 AND 7 AND "work_days" <@ ARRAY['MO','TU','WE','TH','FR','SA','SU']::text[])
);
--> statement-breakpoint
-- A proposal made from a real invitation (text/calendar, METHOD:REQUEST): who organises it, whether it
-- is all-day or repeats, and the event an updated invitation moves when it is accepted.
ALTER TABLE "calendar_proposals" ADD COLUMN IF NOT EXISTS "organizer" jsonb;
--> statement-breakpoint
ALTER TABLE "calendar_proposals" ADD COLUMN IF NOT EXISTS "all_day" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "calendar_proposals" ADD COLUMN IF NOT EXISTS "rrule" text;
--> statement-breakpoint
ALTER TABLE "calendar_proposals" ADD COLUMN IF NOT EXISTS "replaces_event_id" uuid REFERENCES "calendar_events"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- The invitations a person got by mail, one row per invitation (UID + RECURRENCE-ID) however many of
-- their mailboxes received it: its latest state, and when it last changed in a way they are told about.
CREATE TABLE IF NOT EXISTS "calendar_mail_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" text NOT NULL,
	"uid" text NOT NULL,
	"recurrence_id" text DEFAULT '' NOT NULL,
	"sequence" integer NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"organizer" jsonb NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean NOT NULL,
	"rrule" text,
	"mailbox_id" uuid NOT NULL REFERENCES "mailboxes"("id") ON DELETE CASCADE,
	"message_id" uuid NOT NULL REFERENCES "inbox_messages"("id") ON DELETE CASCADE,
	"proposal_id" uuid REFERENCES "calendar_proposals"("id") ON DELETE SET NULL,
	"changed_at" timestamp with time zone NOT NULL,
	"pushed_at" timestamp with time zone,
	CONSTRAINT "calendar_mail_invites_kind_check" CHECK ("kind" IN ('invited', 'moved', 'cancelled')),
	CONSTRAINT "calendar_mail_invites_span_check" CHECK ("ends_at" >= "starts_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_mail_invites_uniq" ON "calendar_mail_invites" ("member_id", "uid", "recurrence_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calendar_mail_invites_member_changed_idx" ON "calendar_mail_invites" ("member_id", "changed_at");
