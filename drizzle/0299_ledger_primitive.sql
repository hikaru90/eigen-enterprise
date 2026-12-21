-- Ledger primitive (plan/phase-business-ledger.md §4.1, C1, C8): hash-chained, append-only
-- event ledgers (archive, journal). The database itself refuses UPDATE/DELETE/TRUNCATE.
CREATE TABLE IF NOT EXISTS "ledger_events" (
	"ledger" text NOT NULL,
	"seq" bigint NOT NULL,
	"at" timestamptz NOT NULL,
	"actor" jsonb NOT NULL,
	"kind" text NOT NULL,
	"subject_id" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "ledger_events_pkey" PRIMARY KEY ("ledger", "seq")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_events_subject_idx" ON "ledger_events" ("ledger", "subject_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ledger_heads" (
	"ledger" text PRIMARY KEY NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ledger_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'ledger_events is append-only (GoBD, § 146 (4) AO)';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ledger_events_no_update_delete"
	BEFORE UPDATE OR DELETE ON "ledger_events"
	FOR EACH ROW EXECUTE FUNCTION ledger_events_append_only();
--> statement-breakpoint
CREATE TRIGGER "ledger_events_no_truncate"
	BEFORE TRUNCATE ON "ledger_events"
	FOR EACH STATEMENT EXECUTE FUNCTION ledger_events_append_only();
--> statement-breakpoint
DO $$
BEGIN
	IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'eigen_app') THEN
		REVOKE UPDATE, DELETE, TRUNCATE ON "ledger_events" FROM eigen_app;
	END IF;
END
$$;
