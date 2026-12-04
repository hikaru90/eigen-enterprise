-- "Wartet auf dich" check-off (wish 10323d4d): the Needs-you items a person ticked off as handled
-- or acknowledged for themselves (dashboard.inbox_done; dashboard.inbox_undone takes it back).
-- Only hides the item for that person: an approval or a question is not decided by it.
-- Company-level (no RLS), like notification_reads: the service touches only the person's rows.
CREATE TABLE IF NOT EXISTS "dashboard_done" (
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"item_key" text NOT NULL,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dashboard_done_pk" PRIMARY KEY ("user_id", "item_key")
);
