-- Outbound webhooks (Owlery's webhook-service, plan/progress.md 2026-12-10): endpoints the company's own
-- systems register to hear about mail, signed deliveries with retries on the mail job queue, and the
-- delivery log per endpoint. The signing secret is sealed (TENANT_MASTER_KEY envelope, like the SES secret).
CREATE TABLE IF NOT EXISTS "mail_webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"event_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sealed_secret" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_failure_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_webhook_endpoints_status_check" CHECK ("status" IN ('active', 'paused', 'auto_disabled'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_webhook_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"endpoint_id" uuid NOT NULL REFERENCES "mail_webhook_endpoints"("id") ON DELETE CASCADE,
	"event_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"response_status" integer,
	"response_time_ms" integer,
	"response_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_webhook_calls_status_check" CHECK ("status" IN ('pending', 'in_progress', 'delivered', 'failed', 'discarded'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_webhook_calls_endpoint_idx" ON "mail_webhook_calls" ("endpoint_id", "created_at");
--> statement-breakpoint
-- One delivery per event per endpoint: two app slots draining the same outbox row insert it once.
CREATE UNIQUE INDEX IF NOT EXISTS "mail_webhook_calls_event_idx" ON "mail_webhook_calls" ("endpoint_id", "event_id");
--> statement-breakpoint
-- What happened, written by triggers whichever code path did it (the send path, SES events, contact
-- lists, domains), drained into deliveries by the email tick. Written only while an endpoint is active.
CREATE TABLE IF NOT EXISTS "mail_webhook_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"op" text NOT NULL,
	"ref_id" uuid NOT NULL,
	"old_status" text,
	"snapshot" jsonb,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "mail_webhook_outbox_kind_check" CHECK ("kind" IN ('message_event', 'contact', 'domain'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_webhook_outbox_created_idx" ON "mail_webhook_outbox" ("created_at");
--> statement-breakpoint
-- How far the webhooks have read the kernel event bus (events other modules emit, e.g. campaigns).
CREATE TABLE IF NOT EXISTS "mail_webhook_bus_cursor" (
	"id" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_ts" timestamp with time zone,
	"last_id" uuid
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mail_webhook_outbox_message_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF EXISTS (SELECT 1 FROM mail_webhook_endpoints WHERE status = 'active') THEN
		INSERT INTO mail_webhook_outbox (kind, op, ref_id) VALUES ('message_event', 'INSERT', NEW.id);
	END IF;
	RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS mail_webhook_outbox_message_event ON mail_message_events;
--> statement-breakpoint
CREATE TRIGGER mail_webhook_outbox_message_event AFTER INSERT ON mail_message_events FOR EACH ROW EXECUTE FUNCTION mail_webhook_outbox_message_event();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mail_webhook_outbox_contact() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM mail_webhook_endpoints WHERE status = 'active') THEN
		RETURN NULL;
	END IF;
	IF TG_OP = 'DELETE' THEN
		INSERT INTO mail_webhook_outbox (kind, op, ref_id, old_status, snapshot)
		VALUES ('contact', 'DELETE', OLD.id, OLD.status, to_jsonb(OLD) - 'token');
		RETURN NULL;
	END IF;
	IF TG_OP = 'UPDATE' THEN
		IF OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.email IS NOT DISTINCT FROM NEW.email
			AND OLD.first_name IS NOT DISTINCT FROM NEW.first_name AND OLD.last_name IS NOT DISTINCT FROM NEW.last_name
			AND OLD.properties IS NOT DISTINCT FROM NEW.properties AND OLD.list_id IS NOT DISTINCT FROM NEW.list_id THEN
			RETURN NULL;
		END IF;
		INSERT INTO mail_webhook_outbox (kind, op, ref_id, old_status) VALUES ('contact', 'UPDATE', NEW.id, OLD.status);
		RETURN NULL;
	END IF;
	INSERT INTO mail_webhook_outbox (kind, op, ref_id) VALUES ('contact', 'INSERT', NEW.id);
	RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS mail_webhook_outbox_contact ON mail_contacts;
--> statement-breakpoint
CREATE TRIGGER mail_webhook_outbox_contact AFTER INSERT OR UPDATE OR DELETE ON mail_contacts FOR EACH ROW EXECUTE FUNCTION mail_webhook_outbox_contact();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mail_webhook_outbox_domain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM mail_webhook_endpoints WHERE status = 'active') THEN
		RETURN NULL;
	END IF;
	IF TG_OP = 'DELETE' THEN
		INSERT INTO mail_webhook_outbox (kind, op, ref_id, old_status, snapshot)
		VALUES ('domain', 'DELETE', OLD.id, OLD.status, to_jsonb(OLD) - 'public_key');
		RETURN NULL;
	END IF;
	IF TG_OP = 'UPDATE' THEN
		IF OLD.status IS NOT DISTINCT FROM NEW.status AND OLD.dkim_status IS NOT DISTINCT FROM NEW.dkim_status
			AND OLD.mail_from_status IS NOT DISTINCT FROM NEW.mail_from_status AND OLD.dmarc_added IS NOT DISTINCT FROM NEW.dmarc_added
			AND OLD.tracking IS NOT DISTINCT FROM NEW.tracking AND OLD.receiving IS NOT DISTINCT FROM NEW.receiving THEN
			RETURN NULL;
		END IF;
		INSERT INTO mail_webhook_outbox (kind, op, ref_id, old_status) VALUES ('domain', 'UPDATE', NEW.id, OLD.status);
		RETURN NULL;
	END IF;
	INSERT INTO mail_webhook_outbox (kind, op, ref_id) VALUES ('domain', 'INSERT', NEW.id);
	RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS mail_webhook_outbox_domain ON mail_domains;
--> statement-breakpoint
CREATE TRIGGER mail_webhook_outbox_domain AFTER INSERT OR UPDATE OR DELETE ON mail_domains FOR EACH ROW EXECUTE FUNCTION mail_webhook_outbox_domain();
