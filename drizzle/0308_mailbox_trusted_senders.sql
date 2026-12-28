-- "Not spam" is remembered (wish 638e030b): senders whose mail a mailbox's reader took out of Spam.
-- Later mail from the address goes to the Inbox when SPF/DKIM/DMARC prove it is theirs. Per mailbox;
-- moving their mail to Spam deletes the row.
CREATE TABLE IF NOT EXISTS "mailbox_trusted_senders" (
	"mailbox_id" uuid NOT NULL REFERENCES "mailboxes"("id") ON DELETE CASCADE,
	"address" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("mailbox_id", "address")
);
