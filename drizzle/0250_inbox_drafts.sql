-- Mail drafts (wish: "Entwürfe speichern sollte möglich sein für mails!"): a mail being
-- written, kept per mailbox. Who reads the mailbox reads its drafts (modules/email/inbox/drafts.ts);
-- company-level tables (no RLS), like inbox_messages. The recipient fields are kept as typed:
-- a draft may hold half an address. `version` counts the saves, so a save from an older copy
-- (a second tab, a colleague) is refused instead of overwriting. `origin` 'ai' = prepared by
-- the AI as a reply; nothing sends a draft but a person.
CREATE TABLE IF NOT EXISTS "inbox_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL REFERENCES "mailboxes"("id") ON DELETE CASCADE,
	"mode" text NOT NULL,
	"parent_id" uuid REFERENCES "inbox_messages"("id") ON DELETE CASCADE,
	"to" text DEFAULT '' NOT NULL,
	"cc" text DEFAULT '' NOT NULL,
	"bcc" text DEFAULT '' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"origin" text DEFAULT 'person' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sending_at" timestamp with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_drafts_mode_check" CHECK ("mode" IN ('new', 'reply', 'replyAll', 'forward')),
	CONSTRAINT "inbox_drafts_parent_check" CHECK (("mode" = 'new') = ("parent_id" IS NULL)),
	CONSTRAINT "inbox_drafts_origin_check" CHECK ("origin" IN ('person', 'ai'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbox_drafts_mailbox_idx" ON "inbox_drafts" ("mailbox_id", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inbox_drafts_parent_idx" ON "inbox_drafts" ("parent_id") WHERE "parent_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inbox_draft_attachments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL REFERENCES "inbox_drafts"("id") ON DELETE CASCADE,
	"position" integer NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inbox_draft_attachments_position_idx" ON "inbox_draft_attachments" ("draft_id", "position");
