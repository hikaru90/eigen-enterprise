-- Spam sorting by the decision model (owner, 2026-12-15: "a colleague gets 5 to 10 spam mails an
-- hour"). One switch per mailbox, on by default for new mailboxes. A mailbox whose readers turned
-- all AI reading off keeps it off: its mail is not read for spam either until they switch it on.
ALTER TABLE "mailboxes" ADD COLUMN IF NOT EXISTS "ai_spam" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
UPDATE "mailboxes" SET "ai_spam" = false WHERE NOT "ai_triage" AND NOT "ai_replies";
