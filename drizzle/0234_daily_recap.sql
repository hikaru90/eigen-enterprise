-- The daily recap (wish b91e73fa, modules/recap): it works on its own now (no chat gateway) and is
-- delivered on the bell and as a push. A member's switch (no row = on), the company time zone for
-- members who set none of their own (one row, 'company'; no row = none set), and one row per member
-- per local day (the unique key: a day's recap happens once, also across processes). Company-level
-- tables (no RLS), like notification_reads: the recap only touches the member's own rows.
CREATE TABLE IF NOT EXISTS "recap_member_settings" (
	"member_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recap_company_settings" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"time_zone" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recap_company_settings_one_row" CHECK ("id" = 'company')
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "recap_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"local_day" text NOT NULL,
	"time_zone" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"body" text,
	"attempts" integer DEFAULT 1 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recap_deliveries_status" CHECK ("status" IN ('pending', 'sent', 'empty', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "recap_deliveries_member_day_uidx" ON "recap_deliveries" ("member_id", "local_day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "recap_deliveries_member_created_idx" ON "recap_deliveries" ("member_id", "created_at");
