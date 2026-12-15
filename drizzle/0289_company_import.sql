-- Company import (plan/phase-export.md X4, wish 29a13de3): one row per company export brought into
-- this install. The archive itself lives on disk under <state dir>/imports/<id>.zip; this row holds
-- what its manifest says (the exported people), the admin's people → member map, progress and the
-- final report. Admins only (kernel.import_company_start / _assign / _run / _status).
CREATE TABLE IF NOT EXISTS "company_import" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "requested_by" text NOT NULL,
  "status" text NOT NULL DEFAULT 'uploaded',
  "bytes" bigint,
  "source" jsonb NOT NULL,
  "people" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "assignments" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "progress" jsonb,
  "report" jsonb,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  CONSTRAINT "company_import_status_check" CHECK ("status" IN ('uploaded', 'queued', 'running', 'done', 'failed', 'deleted'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_import_created_idx" ON "company_import" ("created_at" DESC);
