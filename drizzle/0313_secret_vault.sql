-- Kept secrets: a password or key found in what goes to an AI provider is taken out, sealed here
-- (AES-256-GCM, a key derived from TENANT_MASTER_KEY, src/lib/server/secrets/vault.ts), and replaced by
-- the reference secret://<kind>-<id>. One row per owner and value (id = a keyed hash of both).
CREATE TABLE IF NOT EXISTS "secret_vault" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
	"kind" text NOT NULL,
	"label" text,
	"sealed" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "secret_vault_id_check" CHECK ("id" ~ '^[0-9a-f]{12}$'),
	CONSTRAINT "secret_vault_label_check" CHECK ("label" IS NULL OR length("label") BETWEEN 1 AND 80)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "secret_vault_user_idx" ON "secret_vault" ("user_id", "created_at");
--> statement-breakpoint
-- Private from the first deploy on, before enable_rls.sql runs again (keep identical).
ALTER TABLE "secret_vault" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "secret_vault" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS secret_vault_isolation ON "secret_vault";
--> statement-breakpoint
CREATE POLICY secret_vault_isolation ON "secret_vault"
  FOR ALL
  USING (user_id = current_setting('app.current_user_id', true))
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
