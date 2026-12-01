-- Contribute 81f2b4a7: a removed member keeps their name in the company, so
-- authorship (messages, tasks, proposals, contacts …) still reads
-- "Ana Silva (former member)". members.remove writes the row in the same
-- transaction that deletes the user (access is revoked exactly as before);
-- no foreign key: the user row is gone by design.
CREATE TABLE IF NOT EXISTS "former_member" (
	"user_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL
);
