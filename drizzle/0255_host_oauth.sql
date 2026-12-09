-- The host OAuth service (plan/phase-seo-modules.md S5): every module connects accounts (Google,
-- Microsoft) through the core. A grant is one module's sealed access to one owner's account at one
-- provider (tokens sealed with a key derived from TENANT_MASTER_KEY); a state is a sign-in in flight
-- (ten minutes). Calendar's existing tokens are moved into oauth_grants by Calendar at runtime (they
-- must be unsealed and sealed again), so calendar_connections.refresh_token_sealed may now be empty
-- for connections made through the host. Only adds.
CREATE TABLE IF NOT EXISTS "oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"module_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"provider" text NOT NULL,
	"scopes" text[] NOT NULL,
	"account_email" text,
	"refresh_token_sealed" text NOT NULL,
	"access_token_sealed" text,
	"access_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_grants_module_owner_provider_uniq" ON "oauth_grants" ("module_id", "owner_id", "provider");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_states" (
	"state" text PRIMARY KEY NOT NULL,
	"module_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"provider" text NOT NULL,
	"scopes" text[] NOT NULL,
	"code_verifier" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"return_to" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "calendar_connections" ALTER COLUMN "refresh_token_sealed" DROP NOT NULL;
