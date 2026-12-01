-- Booking pages (Contribute 70ec4809): a member's bookable windows and slot
-- length behind a public link (/book/<slug>, no sign-in; the unguessable slug
-- is the proof), and the bookings guests made there (each an event with a
-- video call on the member's calendar). One booking per page and start.
-- Company-level tables (no RLS), like calendar_events: modules/calendar/booking.ts
-- decides who sees what.

CREATE TABLE IF NOT EXISTS "calendar_booking_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"windows" jsonb NOT NULL,
	"time_zone" text NOT NULL,
	"horizon_days" integer NOT NULL,
	"notice_minutes" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_booking_pages_title_check" CHECK (length(btrim("title")) BETWEEN 1 AND 300),
	CONSTRAINT "calendar_booking_pages_duration_check" CHECK ("duration_minutes" BETWEEN 10 AND 240),
	CONSTRAINT "calendar_booking_pages_horizon_check" CHECK ("horizon_days" BETWEEN 1 AND 60),
	CONSTRAINT "calendar_booking_pages_notice_check" CHECK ("notice_minutes" BETWEEN 0 AND 10080)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_booking_pages_slug_uniq" ON "calendar_booking_pages" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calendar_booking_pages_owner_idx" ON "calendar_booking_pages" ("owner_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "calendar_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"page_id" uuid NOT NULL REFERENCES "calendar_booking_pages"("id") ON DELETE CASCADE,
	"event_id" uuid REFERENCES "calendar_events"("id") ON DELETE SET NULL,
	"guest_name" text NOT NULL,
	"guest_email" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_bookings_span_check" CHECK ("ends_at" > "starts_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "calendar_bookings_slot_uniq" ON "calendar_bookings" ("page_id", "starts_at");
