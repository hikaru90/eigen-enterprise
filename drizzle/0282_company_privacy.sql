-- Privacy mode (phase-privacy-mode.md P1/P2): one company row ('company'); no row = off.
-- On: every human member not in shown_user_ids is a hidden person, and no member email is shown
-- where people are listed or picked. Set only through settings.privacy_mode_set (owner or admin).
CREATE TABLE IF NOT EXISTS "company_privacy" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"privacy_mode" boolean NOT NULL,
	"shown_user_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
