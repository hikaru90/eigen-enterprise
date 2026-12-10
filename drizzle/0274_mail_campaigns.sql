-- Owlery's campaigns in Email › Marketing mail (plan/progress.md, 2026-12-10): one email (a saved
-- template, any format) sent once to everyone subscribed on one or more lists, now or at a set
-- time, in rate-limited batches through the one send path. Expand only: new tables, a nullable
-- column on the sent-mail log and a widened source check.
--
-- mail_campaigns           the campaign: template, lists (mail_campaign_lists), sender, subject and
--                          preheader overrides, schedule, batch size / window / rate, and the send's
--                          lease (lease_until) so a restarted server resumes without a second sender.
-- mail_campaign_recipients one row per address the send reaches (fixed when the send starts, unique
--                          per campaign: nobody gets it twice) with its log row and the first time
--                          it was sent, delivered, opened, clicked, bounced, complained, unsubscribed.
-- mail_campaign_idempotency the public API's Idempotency-Key replays (24 h), Owlery's idempotency
--                          service for campaign creation and scheduling.

CREATE TABLE IF NOT EXISTS "mail_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"template_id" uuid REFERENCES "mail_templates"("id") ON DELETE SET NULL,
	"from_address" text,
	"reply_to" text,
	"subject" text,
	"preheader" text,
	"scheduled_at" timestamp with time zone,
	"batch_size" integer DEFAULT 500 NOT NULL,
	"batch_window_minutes" integer DEFAULT 0 NOT NULL,
	"send_rate" integer DEFAULT 10 NOT NULL,
	"next_batch_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"paused_reason" text,
	"created_via" text DEFAULT 'ui' NOT NULL,
	"api_key_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_campaigns_status_check" CHECK ("status" IN ('draft', 'scheduled', 'running', 'paused', 'sent')),
	CONSTRAINT "mail_campaigns_created_via_check" CHECK ("created_via" IN ('ui', 'agent', 'api')),
	CONSTRAINT "mail_campaigns_batch_size_check" CHECK ("batch_size" BETWEEN 1 AND 10000),
	CONSTRAINT "mail_campaigns_batch_window_check" CHECK ("batch_window_minutes" BETWEEN 0 AND 1440),
	CONSTRAINT "mail_campaigns_send_rate_check" CHECK ("send_rate" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_campaigns_due_idx" ON "mail_campaigns" ("status", "scheduled_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_campaigns_created_idx" ON "mail_campaigns" ("created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_campaign_lists" (
	"campaign_id" uuid NOT NULL REFERENCES "mail_campaigns"("id") ON DELETE CASCADE,
	"list_id" uuid NOT NULL REFERENCES "mail_contact_lists"("id") ON DELETE CASCADE,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "mail_campaign_lists_pk" PRIMARY KEY ("campaign_id", "list_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_campaign_lists_list_idx" ON "mail_campaign_lists" ("list_id");
--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "campaign_id" uuid REFERENCES "mail_campaigns"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_messages_campaign_idx" ON "mail_messages" ("campaign_id", "to_address") WHERE "campaign_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "mail_messages" DROP CONSTRAINT IF EXISTS "mail_messages_source_check";
--> statement-breakpoint
ALTER TABLE "mail_messages" ADD CONSTRAINT "mail_messages_source_check" CHECK ("source" IN ('system', 'agent', 'api', 'test', 'template', 'flow', 'double_opt_in', 'campaign'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_campaign_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"campaign_id" uuid NOT NULL REFERENCES "mail_campaigns"("id") ON DELETE CASCADE,
	"email" text NOT NULL,
	"contact_id" uuid REFERENCES "mail_contacts"("id") ON DELETE SET NULL,
	"list_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"message_id" uuid REFERENCES "mail_messages"("id") ON DELETE SET NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"clicked_at" timestamp with time zone,
	"bounced_at" timestamp with time zone,
	"hard_bounced" boolean DEFAULT false NOT NULL,
	"complained_at" timestamp with time zone,
	"unsubscribed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_campaign_recipients_status_check" CHECK ("status" IN ('pending', 'sending', 'sent', 'suppressed', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mail_campaign_recipients_once_idx" ON "mail_campaign_recipients" ("campaign_id", "email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_campaign_recipients_status_idx" ON "mail_campaign_recipients" ("campaign_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "mail_campaign_recipients_message_idx" ON "mail_campaign_recipients" ("message_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mail_campaign_idempotency" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"response_status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_campaign_idempotency_status_check" CHECK ("status" IN ('pending', 'done'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mail_campaign_idempotency_key_idx" ON "mail_campaign_idempotency" ("key_id", "idempotency_key");
