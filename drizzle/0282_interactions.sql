-- The interaction ledger (plan/phase-crm.md §3.1, C0): who talked to whom and when, reported by the
-- modules that saw it (Email's mailboxes, Calendar's meetings, Calls) through ctx.interactions.
-- Metadata only: never a subject, body or snippet. Company-level tables (no RLS): every member may
-- read who/when/channel/which member (owner, 2026-12-14); src/lib/server/interactions is the only writer.
CREATE TABLE IF NOT EXISTS "interaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_module" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"direction" text NOT NULL,
	-- The member on our side (whose mailbox, calendar or call it was); null for a shared mailbox.
	"member_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
	-- Our side's channel, lower case: the mailbox's address (a shared mailbox's too), a calendar's address.
	"via" text,
	-- The same exchange seen from several sides (an RFC Message-ID, an event UID, a call id): totals count it once.
	"exchange_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interaction_source_kind_check" CHECK ("source_kind" IN ('mail', 'meeting', 'call', 'message')),
	CONSTRAINT "interaction_direction_check" CHECK ("direction" IN ('inbound', 'outbound', 'internal', 'meeting'))
);
--> statement-breakpoint
-- A report is idempotent: the same source item upserts its one row.
CREATE UNIQUE INDEX IF NOT EXISTS "interaction_source_idx" ON "interaction" ("source_module", "source_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "interaction_member_idx" ON "interaction" ("member_user_id", "occurred_at" DESC) WHERE "member_user_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "interaction_participant" (
	"interaction_id" uuid NOT NULL REFERENCES "interaction"("id") ON DELETE CASCADE,
	-- Normalised: trimmed, lower case.
	"address" text NOT NULL,
	"role" text NOT NULL,
	-- A copy of the interaction's time, so a lookup by address reads one index in time order.
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "interaction_participant_pk" PRIMARY KEY ("interaction_id", "address", "role"),
	CONSTRAINT "interaction_participant_role_check" CHECK ("role" IN ('from', 'to', 'cc', 'guest'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "interaction_participant_address_idx" ON "interaction_participant" ("address", "occurred_at" DESC);
--> statement-breakpoint
-- A member who keeps their own mailbox, calendar and calls out of the ledger (interactions.set_my_participation).
CREATE TABLE IF NOT EXISTS "interaction_opt_out" (
	"user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- One run of interactions.backfill (the job interactions_backfill): every module reports what it already holds.
CREATE TABLE IF NOT EXISTS "interaction_backfill_run" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requested_by" text NOT NULL,
	-- Set: only this member's own sources (they included themselves again); null: the whole company.
	"member_user_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "interaction_backfill_run_status_check" CHECK ("status" IN ('pending', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "interaction_backfill_run_created_idx" ON "interaction_backfill_run" ("created_at" DESC);
