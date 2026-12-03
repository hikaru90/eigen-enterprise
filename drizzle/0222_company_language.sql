-- Wish 1fa4af6f: the company's default UI language (one row, 'company'; no row
-- = never chose, the app speaks English) set by the owner or an admin, and a
-- member's own explicit choice (NULL = follows the company default). Existing
-- members never had a way to choose (preferred_ui_locale was only ever the
-- default), so they all start following the company.
CREATE TABLE IF NOT EXISTS "company_language" (
	"id" text PRIMARY KEY DEFAULT 'company' NOT NULL,
	"locale" text NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "user_preference" ADD COLUMN IF NOT EXISTS "ui_locale_choice" text;
