-- Contribute 979cad5c: a person's backup (recovery) email address. Sign-in
-- codes can be sent there when the main mailbox is out of reach — only once
-- it is verified (verified_at) by a code sent to it. The pending code is
-- stored hashed (sha-256), expires, and allows a few attempts.
CREATE TABLE IF NOT EXISTS "user_backup_email" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE cascade,
	"email" text NOT NULL,
	"verified_at" timestamp with time zone,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" integer DEFAULT 0 NOT NULL,
	"code_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
