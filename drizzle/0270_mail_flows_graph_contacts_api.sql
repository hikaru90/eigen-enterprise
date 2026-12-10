-- Owlery's flows, contact books and public API v1 in eigenEnterprise (plan/progress.md, 2026-12-10).
-- Expand only: every old row stays valid, an older app keeps working on this schema.
--
-- Flows become Owlery's node graph (the canvas editor): mail_flows.graph holds { nodes, edges }
-- (trigger, sendEmail, wait, end) and an enrollment remembers the node it is at. Existing flows
-- and enrollments are carried over here: the ordered steps become a chain
-- trigger -> step 1 -> ... -> end with the step ids as node ids, and every enrollment's
-- step_index becomes the id of that step's node ('end' past the last step).
ALTER TABLE "mail_flows" ADD COLUMN IF NOT EXISTS "graph" jsonb;
--> statement-breakpoint
ALTER TABLE "mail_flow_enrollments" ADD COLUMN IF NOT EXISTS "current_node_id" text;
--> statement-breakpoint
UPDATE "mail_flows" AS f SET "graph" = jsonb_build_object(
  'nodes',
    jsonb_build_array(jsonb_build_object('id', 'trigger', 'type', 'trigger', 'position', jsonb_build_object('x', 0, 'y', 0), 'data', '{}'::jsonb))
    || COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', s.step ->> 'id',
          'type', CASE s.step ->> 'type' WHEN 'send' THEN 'sendEmail' ELSE 'wait' END,
          'position', jsonb_build_object('x', 0, 'y', s.ord * 140),
          'data', (s.step - 'id') - 'type'
        ) ORDER BY s.ord)
      FROM jsonb_array_elements(f."steps") WITH ORDINALITY AS s(step, ord)
    ), '[]'::jsonb)
    || jsonb_build_array(jsonb_build_object('id', 'end', 'type', 'end', 'position', jsonb_build_object('x', 0, 'y', (jsonb_array_length(f."steps") + 1) * 140), 'data', '{}'::jsonb)),
  'edges', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', 'e-' || c.src || '-' || c.dst, 'source', c.src, 'target', c.dst) ORDER BY c.ord)
    FROM (
      SELECT chain.ord, chain.node AS src, LEAD(chain.node, 1, 'end') OVER (ORDER BY chain.ord) AS dst
      FROM (
        SELECT 0::bigint AS ord, 'trigger'::text AS node
        UNION ALL
        SELECT s.ord, s.step ->> 'id' FROM jsonb_array_elements(f."steps") WITH ORDINALITY AS s(step, ord)
      ) AS chain
    ) AS c
  ), '[]'::jsonb)
)
WHERE f."graph" IS NULL;
--> statement-breakpoint
UPDATE "mail_flow_enrollments" AS e SET "current_node_id" = COALESCE(
  (SELECT f."steps" -> e."step_index" ->> 'id' FROM "mail_flows" AS f WHERE f."id" = e."flow_id"),
  'end'
)
WHERE e."current_node_id" IS NULL;
--> statement-breakpoint
-- Contact books (Owlery): an emoji, the custom fields its contacts carry (Owlery's "variables",
-- each a contact property name usable as {{ name }} in mail), free book properties, and the
-- double-opt-in mail: sender, subject and a template (any format, the builder's owl included)
-- that carries the {{ confirm_url }} link. No template = the built-in confirmation mail.
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "emoji" text;
--> statement-breakpoint
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "fields" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "properties" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "doi_from" text;
--> statement-breakpoint
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "doi_subject" text;
--> statement-breakpoint
ALTER TABLE "mail_contact_lists" ADD COLUMN IF NOT EXISTS "doi_template_id" uuid REFERENCES "mail_templates"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- A confirmation link works for 7 days after its mail went out (Owlery's expiry); a resend renews it.
-- Contacts pending before this release keep a working link (null = sent before the expiry existed).
ALTER TABLE "mail_contacts" ADD COLUMN IF NOT EXISTS "confirmation_sent_at" timestamp with time zone;
--> statement-breakpoint
-- API v1 sends (Owlery's /api/v1/emails): more than one To, Cc, Bcc, attachments, In-Reply-To.
-- recipients is null for the classic one-recipient mail (to_address alone).
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "recipients" jsonb;
--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "attachments" jsonb;
--> statement-breakpoint
ALTER TABLE "mail_messages" ADD COLUMN IF NOT EXISTS "in_reply_to" uuid;
--> statement-breakpoint
-- A key's second mail scope (Owlery's FULL vs SENDING permission): "Can manage mail" lets it read and
-- change contact books, contacts and domains through the v1 API. Only an admin can tick it; an app's
-- injected sending key never has it.
ALTER TABLE "user_api_key" ADD COLUMN IF NOT EXISTS "mail_manage" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Idempotency-Key for the v1 API (Owlery's idempotency-service): the first answer per key and
-- Idempotency-Key is replayed for 24 hours; the same key with another body is a 409.
CREATE TABLE IF NOT EXISTS "mail_api_idempotency" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key_id" uuid NOT NULL REFERENCES "user_api_key"("id") ON DELETE CASCADE,
	"idempotency_key" text NOT NULL,
	"route" text NOT NULL,
	"body_hash" text NOT NULL,
	"status" text NOT NULL,
	"response_status" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_api_idempotency_status_check" CHECK ("status" IN ('pending', 'done'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "mail_api_idempotency_key_idx" ON "mail_api_idempotency" ("key_id", "idempotency_key");
