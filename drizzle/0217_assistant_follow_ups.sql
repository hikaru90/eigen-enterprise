-- Wish 8ec921d9: "I'll tell you when …" is kept. When the assistant promises to come back
-- to the person, it schedules a follow-up in the same reply: at due_at the assistant runs
-- the recorded check in that chat (as the person, through the kernel registry), its reply
-- lands in the chat and the person gets a notification. Private to the person (RLS on
-- user_id, enable_rls.sql); the dispatcher finds due rows with the admin connection.
CREATE TABLE IF NOT EXISTS "assistant_follow_ups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"agent_id" text NOT NULL,
	"session_id" uuid NOT NULL REFERENCES "chat_session"("id") ON DELETE CASCADE,
	"check_text" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fired_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_follow_ups_check_text_check" CHECK (length(btrim("check_text")) BETWEEN 1 AND 2000),
	CONSTRAINT "assistant_follow_ups_status_check" CHECK ("status" IN ('pending', 'running', 'delivered', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_follow_ups_due_idx" ON "assistant_follow_ups" ("status", "due_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_follow_ups_user_idx" ON "assistant_follow_ups" ("user_id", "created_at");
--> statement-breakpoint
ALTER TABLE "assistant_follow_ups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assistant_follow_ups" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS assistant_follow_ups_isolation ON "assistant_follow_ups";
--> statement-breakpoint
CREATE POLICY assistant_follow_ups_isolation ON "assistant_follow_ups"
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
