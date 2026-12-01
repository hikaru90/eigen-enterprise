-- Assisted onboarding, company level: the owner skipped the website step
-- (declined the founding interview, or the company already has a website).
-- One row ('company'); a skip is recorded once and never comes back.
CREATE TABLE IF NOT EXISTS "company_onboarding" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"website_skipped_at" timestamp with time zone,
	"website_skipped_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
