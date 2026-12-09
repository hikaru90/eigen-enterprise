-- Module tables (plan/phase-module-tables.md): each module gets its own schema mod_<id> and a login
-- role that may use only that schema (src/lib/server/module-db.ts). Two things in the core make
-- that hold:
--
-- 1. The public schema is no longer usable by every role (PUBLIC). Until now any role that could
--    connect could call its functions, SECURITY DEFINER ones included (roadmap_ensure_project
--    writes core tables). The core's own roles keep it: the owner owns the schema, and the app role
--    (APP_DB_ROLE, eigen_app) is granted USAGE by scripts/ensure-app-role.mjs; it is granted here
--    as well when it exists, so nothing depends on the order of the two.
REVOKE USAGE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'eigen_app') THEN
    GRANT USAGE ON SCHEMA public TO eigen_app;
  END IF;
END $$;
--> statement-breakpoint
-- 2. A module's role runs its own migrations and writes their bookkeeping rows in the same
--    transaction; row-level security keeps it to its own rows (one policy per module role, made
--    when the module is provisioned). The table's owner (the core) is not subject to it.
ALTER TABLE drizzle.__ee_module_migrations ENABLE ROW LEVEL SECURITY;
