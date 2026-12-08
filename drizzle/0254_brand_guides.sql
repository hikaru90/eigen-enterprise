-- The brand guideline (plan/phase-brand-process.md): one open guideline per company, every decision
-- of a step with who and when, and its pictures. Starting over archives, nothing is deleted.
-- Company-level (no RLS), like the other brand tables: every member may read the brand; the tools
-- (brand.guide_*) decide who writes.
CREATE TABLE IF NOT EXISTS "brand_guides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"today" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confirmed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reviews" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text,
	"archived_at" timestamp with time zone,
	"archived_by" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "brand_guides_one_open" ON "brand_guides" ((true)) WHERE "archived_at" is null;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brand_guide_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guide_id" uuid NOT NULL REFERENCES "brand_guides"("id") ON DELETE cascade,
	"step_id" text NOT NULL,
	"answers" jsonb NOT NULL,
	"own_mark" text NOT NULL,
	"before_mark" text NOT NULL,
	"tested" boolean NOT NULL,
	"decided_by" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "brand_guide_decisions_step_idx" ON "brand_guide_decisions" ("guide_id", "step_id", "decided_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "brand_guide_pictures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_guide_pictures_mime_check" CHECK ("mime" in ('image/webp', 'image/png', 'image/jpeg'))
);
