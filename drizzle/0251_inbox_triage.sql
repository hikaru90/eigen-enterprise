-- Arrived mail, read ahead (wish: "E-Mails voranalysiert … To-Dos extrahieren … wenn da kein Task
-- drin ist, ein Summary" and "eine Antwort schon vorformuliert"). Two switches per mailbox, on by
-- default (owner decision): the to-dos or summary above a mail, and the reply prepared as a draft.
-- Only mail that arrives from now on is read (the job is queued at arrival; no backfill).
ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "ai_triage" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "ai_replies" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- One row per mail read: what the decision model decided (null = that switch was off) and the
-- summary. Company-level tables (no RLS), like inbox_messages: the mailbox's readers see them.
CREATE TABLE IF NOT EXISTS "inbox_triage" (
	"message_id" uuid PRIMARY KEY NOT NULL REFERENCES "inbox_messages"("id") ON DELETE CASCADE,
	"needs_action" boolean,
	"needs_reply" boolean,
	"summary" text,
	"reply_state" text DEFAULT 'none' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_triage_reply_state_check" CHECK ("reply_state" IN ('none', 'wanted', 'done'))
);
--> statement-breakpoint
-- The to-dos the model wrote. One becomes a task only when a person takes it (taken_by).
CREATE TABLE IF NOT EXISTS "inbox_todos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" uuid NOT NULL REFERENCES "inbox_triage"("message_id") ON DELETE CASCADE,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"taken_by" text,
	"taken_at" timestamp with time zone,
	"task_id" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inbox_todos_position_idx" ON "inbox_todos" ("message_id", "position");
