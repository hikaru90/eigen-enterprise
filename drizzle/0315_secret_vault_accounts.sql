-- Kept secrets as accounts: whose login it is and where it belongs, a short name to tell two accounts at
-- one service apart (gmail-onni, gmail-ada), a note, and who else may use it.
ALTER TABLE "secret_vault" ADD COLUMN IF NOT EXISTS "username" text;
--> statement-breakpoint
ALTER TABLE "secret_vault" ADD COLUMN IF NOT EXISTS "location" text;
--> statement-breakpoint
ALTER TABLE "secret_vault" ADD COLUMN IF NOT EXISTS "slug" text;
--> statement-breakpoint
ALTER TABLE "secret_vault" ADD COLUMN IF NOT EXISTS "description" text;
--> statement-breakpoint
ALTER TABLE "secret_vault" ADD COLUMN IF NOT EXISTS "shared_with" text[] DEFAULT '{}' NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "secret_vault_slug_idx" ON "secret_vault" ("user_id", "slug");
--> statement-breakpoint
-- Who may do what (enable_rls.sql, keep identical): owner and admins of the company everything, a person it
-- is shared with reads, anyone else nothing.
DROP POLICY IF EXISTS secret_vault_isolation ON "secret_vault";
--> statement-breakpoint
DROP POLICY IF EXISTS secret_vault_read ON "secret_vault";
--> statement-breakpoint
CREATE POLICY secret_vault_read ON "secret_vault"
  FOR SELECT
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR current_setting('app.current_user_id', true) = ANY (shared_with)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
--> statement-breakpoint
DROP POLICY IF EXISTS secret_vault_keep ON "secret_vault";
--> statement-breakpoint
CREATE POLICY secret_vault_keep ON "secret_vault"
  FOR INSERT
  WITH CHECK (user_id = current_setting('app.current_user_id', true));
--> statement-breakpoint
DROP POLICY IF EXISTS secret_vault_change ON "secret_vault";
--> statement-breakpoint
CREATE POLICY secret_vault_change ON "secret_vault"
  FOR UPDATE
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
--> statement-breakpoint
DROP POLICY IF EXISTS secret_vault_delete ON "secret_vault";
--> statement-breakpoint
CREATE POLICY secret_vault_delete ON "secret_vault"
  FOR DELETE
  USING (
    user_id = current_setting('app.current_user_id', true)
    OR EXISTS (SELECT 1 FROM "user" u WHERE u.id = current_setting('app.current_user_id', true) AND u.role IN ('owner', 'admin'))
  );
