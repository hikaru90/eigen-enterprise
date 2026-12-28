-- Usage signals (fleet feature `activity`, ee/src/fleet/protocol.ts activityV1): whether the company uses its server,
-- counted on the server. The rows stay here: only day counts and totals leave it, in the fleet report
-- (src/lib/server/fleet/activity.ts), never a person's id. Company-level (no RLS): only that count reads them.
-- member_sign_ins: one row per session created for a human production member (src/lib/server/auth.ts).
CREATE TABLE IF NOT EXISTS "member_sign_ins" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "member_sign_ins_at_idx" ON "member_sign_ins" ("at");
--> statement-breakpoint
-- member_activity_days: one row per member and UTC day with a signed-in request; last_at moves on at most once an hour.
CREATE TABLE IF NOT EXISTS "member_activity_days" (
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"day" date NOT NULL,
	"first_at" timestamp with time zone NOT NULL,
	"last_at" timestamp with time zone NOT NULL,
	CONSTRAINT "member_activity_days_pk" PRIMARY KEY ("user_id", "day")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "member_activity_days_day_idx" ON "member_activity_days" ("day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "member_activity_days_last_at_idx" ON "member_activity_days" ("last_at");
--> statement-breakpoint
-- server_error_days: the server's own errors (HTTP 5xx answers) per UTC day.
CREATE TABLE IF NOT EXISTS "server_error_days" (
	"day" date PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "server_error_days_count_check" CHECK ("count" >= 0)
);
