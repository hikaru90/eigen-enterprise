-- Bell notices from official modules (wish 82d4a652: "notify users when they get added to a call"):
-- an item a module puts into one person's notification inbox through the SDK
-- (notificationsOf(ctx).notify). `key` is the module's idempotency key, scoped per module and person:
-- the same notice is never added twice. The bell reads them as kind module (notifications.inbox), read
-- marks stay in notification_reads. Company-level table (no RLS), like notification_reads: only the
-- module host writes, and the inbox reads only the signed-in person's own rows.
CREATE TABLE IF NOT EXISTS "module_notices" (
	"module_id" text NOT NULL,
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"href" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "module_notices_pk" PRIMARY KEY ("module_id", "user_id", "key")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "module_notices_user_created_idx" ON "module_notices" ("user_id", "created_at");
