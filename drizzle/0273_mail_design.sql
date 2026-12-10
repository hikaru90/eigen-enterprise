-- Marketing mail's design (plan/progress.md, 2026-12-10: Owlery's builder, complete): public mail
-- assets (images, logos, fonts served at /api/mail/assets/<id>; bytes in Drive storage's
-- mail-assets area), sections saved from the builder, and the email design values on top of the
-- Brand (one row). Expand only: three new tables.
CREATE TABLE IF NOT EXISTS "mail_assets" (
  "id" text PRIMARY KEY,
  "sha256" text NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('image', 'logo', 'font')),
  "name" text NOT NULL,
  "filename" text NOT NULL,
  "mime" text NOT NULL,
  "size" integer NOT NULL CHECK ("size" >= 0),
  "created_by" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "mail_assets_sha256_idx" ON "mail_assets" ("sha256");

CREATE TABLE IF NOT EXISTS "mail_sections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "description" text,
  "html" text NOT NULL,
  "created_by" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "mail_design" (
  "id" smallint PRIMARY KEY CHECK ("id" = 1),
  "notes" text NOT NULL DEFAULT '',
  "tokens" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "proposal" jsonb,
  "updated_by" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

-- Owlery's template tags and description ("prompt": what the email is for, the AI's default
-- brief). Expand only: two new columns with defaults.
ALTER TABLE "mail_templates" ADD COLUMN IF NOT EXISTS "description" text;
ALTER TABLE "mail_templates" ADD COLUMN IF NOT EXISTS "tags" jsonb NOT NULL DEFAULT '[]'::jsonb;
