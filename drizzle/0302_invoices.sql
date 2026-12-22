-- Invoices sent and received (S1), next to the archive in the kernel. A draft may change or be
-- discarded; once final its content never changes again (§ 146 (4) AO): a mistake is a
-- cancellation plus a new invoice. Payments are entries of their own, taken back by a reversing
-- entry, never edited. Actors are jsonb snapshots, no FK to user. Every write also appends an
-- `invoices` ledger event in the same transaction (src/lib/server/invoices/service.ts).
-- Links within a table (cancels, cancelled by, reverses) carry no foreign key: a company import sets
-- such keys with an UPDATE after the rows, which these tables refuse. The service writes both sides.
CREATE TABLE IF NOT EXISTS "invoice_settings" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"seller" jsonb,
	"small_business" boolean DEFAULT false NOT NULL,
	"number_prefix" text DEFAULT 'RE-' NOT NULL,
	"payment_days" integer DEFAULT 14 NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_settings_singleton" CHECK ("id" = 1)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invoice_counters" (
	"year" integer PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"direction" text NOT NULL,
	"kind" text DEFAULT 'invoice' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"number" text,
	"counterparty" text,
	"issue_date" date,
	"due_date" date,
	"currency" text DEFAULT 'EUR' NOT NULL,
	"net_cents" bigint DEFAULT 0 NOT NULL,
	"tax_cents" bigint DEFAULT 0 NOT NULL,
	"gross_cents" bigint DEFAULT 0 NOT NULL,
	"content" jsonb NOT NULL,
	"seller" jsonb,
	"suggestions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"suggestions_failed" boolean DEFAULT false NOT NULL,
	"read_from" text,
	"read_problems" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"filename" text,
	"archive_document_id" uuid REFERENCES "archive_documents"("id"),
	"cancels_id" uuid,
	"cancelled_by_id" uuid,
	"cancel_reason" text,
	"finalized_at" timestamptz,
	"finalized_by" jsonb,
	"filed_at" timestamptz,
	"filed_by" jsonb,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" jsonb NOT NULL,
	"updated_at" timestamptz DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_direction_check" CHECK ("direction" IN ('out', 'in')),
	CONSTRAINT "invoices_kind_check" CHECK ("kind" IN ('invoice', 'cancellation')),
	CONSTRAINT "invoices_status_check" CHECK ("status" IN ('draft', 'final', 'cancelled')),
	CONSTRAINT "invoices_final_check" CHECK ("status" = 'draft' OR ("finalized_at" IS NOT NULL AND "finalized_by" IS NOT NULL AND "issue_date" IS NOT NULL AND "archive_document_id" IS NOT NULL AND ("direction" = 'in' OR ("number" IS NOT NULL AND "seller" IS NOT NULL)))),
	CONSTRAINT "invoices_net_tax_check" CHECK ("net_cents" + "tax_cents" = "gross_cents" OR "status" = 'draft')
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_out_number_unique" ON "invoices" ("number") WHERE "direction" = 'out';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_in_document_unique" ON "invoices" ("archive_document_id") WHERE "direction" = 'in' AND "status" <> 'cancelled';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_cancels_unique" ON "invoices" ("cancels_id") WHERE "cancels_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoices_direction_date_idx" ON "invoices" ("direction", "issue_date");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "invoice_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL REFERENCES "invoices"("id"),
	"paid_on" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"account" text NOT NULL,
	"note" text,
	"reverses_id" uuid,
	"created_at" timestamptz DEFAULT now() NOT NULL,
	"created_by" jsonb NOT NULL,
	CONSTRAINT "invoice_payments_reverses_unique" UNIQUE ("reverses_id"),
	CONSTRAINT "invoice_payments_amount_check" CHECK ("amount_cents" <> 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoice_payments_invoice_idx" ON "invoice_payments" ("invoice_id");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoices_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
	may_change text[] := ARRAY['status', 'cancelled_by_id', 'cancel_reason', 'filed_at', 'filed_by', 'updated_at'];
BEGIN
	IF TG_OP = 'TRUNCATE' THEN
		RAISE EXCEPTION 'invoices cannot be deleted (GoBD, § 146 (4) AO)';
	END IF;
	IF TG_OP = 'DELETE' THEN
		IF OLD.status <> 'draft' THEN
			RAISE EXCEPTION 'invoice % is final and cannot be deleted (GoBD, § 146 (4) AO)', OLD.id;
		END IF;
		RETURN OLD;
	END IF;
	IF NEW.id <> OLD.id OR NEW.direction <> OLD.direction OR NEW.created_at <> OLD.created_at OR NEW.created_by <> OLD.created_by THEN
		RAISE EXCEPTION 'what an invoice is and who created it never changes';
	END IF;
	IF OLD.status = 'draft' THEN
		IF NEW.status = 'cancelled' THEN
			RAISE EXCEPTION 'a draft is discarded, not cancelled';
		END IF;
		RETURN NEW;
	END IF;
	IF (to_jsonb(NEW) - may_change) IS DISTINCT FROM (to_jsonb(OLD) - may_change) THEN
		RAISE EXCEPTION 'invoice % is final: its content never changes again (GoBD, § 146 (4) AO)', OLD.id;
	END IF;
	IF NEW.status <> OLD.status AND NOT (OLD.status = 'final' AND NEW.status = 'cancelled') THEN
		RAISE EXCEPTION 'invoice %: % cannot become %', OLD.id, OLD.status, NEW.status;
	END IF;
	IF OLD.status = 'cancelled' AND (NEW.cancelled_by_id IS DISTINCT FROM OLD.cancelled_by_id OR NEW.cancel_reason IS DISTINCT FROM OLD.cancel_reason) THEN
		RAISE EXCEPTION 'the cancellation of invoice % never changes again', OLD.id;
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoice_payments_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'invoice_payments is append-only: take a payment back with a reversing entry (GoBD, § 146 (4) AO)';
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION invoice_counters_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF TG_OP = 'UPDATE' AND NEW.year = OLD.year AND NEW.last = OLD.last + 1 THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'invoice numbers only count up by one';
END;
$$;
--> statement-breakpoint
DO $$
BEGIN
	CREATE TRIGGER "invoices_guard" BEFORE UPDATE OR DELETE ON "invoices" FOR EACH ROW EXECUTE FUNCTION invoices_guard();
	CREATE TRIGGER "invoices_no_truncate" BEFORE TRUNCATE ON "invoices" FOR EACH STATEMENT EXECUTE FUNCTION invoices_guard();
	CREATE TRIGGER "invoice_payments_no_update_delete" BEFORE UPDATE OR DELETE ON "invoice_payments" FOR EACH ROW EXECUTE FUNCTION invoice_payments_append_only();
	CREATE TRIGGER "invoice_payments_no_truncate" BEFORE TRUNCATE ON "invoice_payments" FOR EACH STATEMENT EXECUTE FUNCTION invoice_payments_append_only();
	CREATE TRIGGER "invoice_counters_guard" BEFORE UPDATE OR DELETE ON "invoice_counters" FOR EACH ROW EXECUTE FUNCTION invoice_counters_guard();
	CREATE TRIGGER "invoice_counters_no_truncate" BEFORE TRUNCATE ON "invoice_counters" FOR EACH STATEMENT EXECUTE FUNCTION invoice_counters_guard();
	IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'eigen_app') THEN
		REVOKE UPDATE, DELETE, TRUNCATE ON "invoice_payments" FROM eigen_app;
		REVOKE DELETE, TRUNCATE ON "invoice_counters" FROM eigen_app;
		REVOKE TRUNCATE ON "invoices" FROM eigen_app;
	END IF;
END
$$;
