-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step of 2026-12-11 (contribute's 0121/0136 tables adopted into mod_contribute by
-- the module host, src/lib/server/module-db-adopt.ts).
--
-- What it contracts: the compatibility views public.contributions, public.contribution_votes,
-- public.contribute_outbox and public.contribute_share_settings the adoption left for a rollback to a
-- pre-adoption core. No foreign key to "user" exists on these tables (author_id/user_id are plain
-- member ids), so there is nothing else to drop and no member lifecycle hook to wait for. This file is
-- a contract migration, so it moves the downgrade floor to (at least) the adoption release: no core
-- that reads public.contribut* can run after it.
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public, nothing is a view, nothing is dropped).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (shared with recap's contract step).
--  - src/routes/e2e/contribute-phone-home.e2e.ts and traces-phone-home.e2e.ts: their SQL reads and
--    writes contribute_* through the company schema; point it at mod_contribute.
--  - schema.ts in hikaru90/ee-mod-contribute (its own repo, pinned in modules.lock.json; a new release of it): drop the compatibility-view note.
DO $$
DECLARE
	t text;
BEGIN
	-- Dependents first: the views have no dependencies among themselves, but keep the FK order for readers.
	FOREACH t IN ARRAY ARRAY['contribution_votes', 'contribute_outbox', 'contribute_share_settings', 'contributions'] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
