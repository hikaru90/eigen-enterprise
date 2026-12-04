-- Catch-all per domain (wish: one accountable owner, no group needed): mail to an
-- address on this domain that no mailbox holds goes to this one mailbox. One per
-- domain; no row = off (the default). Deleting the mailbox or the domain turns it off.
CREATE TABLE IF NOT EXISTS "mailbox_catch_alls" (
	"domain_id" uuid PRIMARY KEY NOT NULL REFERENCES "mail_domains"("id") ON DELETE CASCADE,
	"mailbox_id" uuid NOT NULL REFERENCES "mailboxes"("id") ON DELETE CASCADE,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mailbox_catch_alls_mailbox_idx" ON "mailbox_catch_alls" ("mailbox_id");
--> statement-breakpoint
-- A shared mailbox is read by one group OR owned by one member (owner_user_id), never both.
-- Loosens 0129's "shared needs a group": every existing row still satisfies the new check.
-- No "needs an owner" either way: owner_user_id is ON DELETE SET NULL, so a member who
-- leaves must not block deleting their user (the mailbox then has no reader until reassigned).
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_shared_one_reader_check" CHECK ("kind" <> 'shared' OR "group_id" IS NULL OR "owner_user_id" IS NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "mailboxes" VALIDATE CONSTRAINT "mailboxes_shared_one_reader_check";
--> statement-breakpoint
ALTER TABLE "mailboxes" DROP CONSTRAINT IF EXISTS "mailboxes_shared_group_check";
