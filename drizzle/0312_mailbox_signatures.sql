-- A person's saved mail signature (wish 333c71dd): one per person and mailbox, plain text without the
-- "-- " line above it. The compose form puts it under new mail and over the quoted text of a reply or
-- forward. A shared mailbox has one per reader. Company-level table (no RLS), like inbox_drafts: only
-- the person themself reads or changes theirs (src/lib/core-modules/email/inbox/signatures.ts).
CREATE TABLE IF NOT EXISTS "mailbox_signatures" (
	"mailbox_id" uuid NOT NULL REFERENCES "mailboxes"("id") ON DELETE CASCADE,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"text" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mailbox_signatures_pkey" PRIMARY KEY ("mailbox_id", "user_id"),
	CONSTRAINT "mailbox_signatures_text_check" CHECK (length("text") BETWEEN 1 AND 2000)
);
