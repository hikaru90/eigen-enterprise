-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step of 2026-12-11 (recap's 0234 tables adopted into mod_recap by the module host,
-- src/lib/server/module-db-adopt.ts; members.remove calls each module's lifecycle.memberRemoved).
--
-- What it contracts, and why only now:
--  1. The foreign keys recap_member_settings.member_id / recap_deliveries.member_id → "user"
--     (ON DELETE CASCADE, from 0234). A module holds no reference into the core (R4); the member's
--     rows go through recap's memberRemoved hook instead. Dropping it before every core in the field
--     runs that hook would leave a removed member's recaps behind (privacy) — hence one release later.
--  2. The compatibility views public.recap_* the adoption left for a rollback to a pre-adoption core.
--     This file is a contract migration, so it moves the downgrade floor to (at least) the adoption
--     release: no core that reads public.recap_* can run after it.
--
-- Written for either place of the tables: a box that skips a release runs this before the module
-- host has adopted them (the tables are still in public). The FKs are found by what they reference,
-- not by name.
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (a skipped-release box adopts after this ran),
--    and treat "mod table, no public view" as the normal adopted state.
--  - module-host/member-lifecycle.ts: with no cascade left, a member removal must also cover a
--    module that is installed but failed to load (its hook is not registered): refuse the removal
--    while any installed module with data of members is not loaded, instead of skipping it.
--  - schema.ts in hikaru90/ee-mod-recap (recap left the core, modules.lock.json): drop the FK note
--    in a recap release, and pin that release in modules.lock.json.
DO $$
DECLARE
	r record;
BEGIN
	FOR r IN
		SELECT n.nspname AS schema, c.relname AS tbl, con.conname AS fk
		  FROM pg_constraint con
		  JOIN pg_class c ON c.oid = con.conrelid
		  JOIN pg_namespace n ON n.oid = c.relnamespace
		 WHERE con.contype = 'f'
		   AND con.confrelid = 'public."user"'::regclass
		   AND c.relname IN ('recap_member_settings', 'recap_deliveries')
		   AND n.nspname IN ('public', 'mod_recap')
	LOOP
		EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', r.schema, r.tbl, r.fk);
	END LOOP;
END $$;
--> statement-breakpoint
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['recap_member_settings', 'recap_company_settings', 'recap_deliveries'] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
