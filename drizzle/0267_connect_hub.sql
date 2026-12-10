-- The sign-in relay (connect-hub, plan/phase-connect-relay.md R1): used only on the makers' instance
-- where the connect-hub module is on. A state row lives while a person signs in at Google / Microsoft
-- (ten minutes, its PKCE verifier sealed); a handoff row holds the sealed token answer until the
-- install that started the sign-in redeems it (single use, two minutes). Both are swept when expired.
-- The daily counts are numbers only (no token, code or address). Company-level, no RLS. Only adds.
CREATE TABLE IF NOT EXISTS "connect_hub_state" (
	"id" text PRIMARY KEY NOT NULL,
	"install_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"scopes" text[] NOT NULL,
	"return_to" text NOT NULL,
	"verifier_sealed" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "connect_hub_state_expires_idx" ON "connect_hub_state" ("expires_at");

CREATE TABLE IF NOT EXISTS "connect_hub_handoff" (
	"id" text PRIMARY KEY NOT NULL,
	"install_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"payload_sealed" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "connect_hub_handoff_expires_idx" ON "connect_hub_handoff" ("expires_at");

CREATE TABLE IF NOT EXISTS "connect_hub_daily" (
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "connect_hub_daily_pk" PRIMARY KEY("day","kind")
);
