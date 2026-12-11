-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step (2026-12-11): the GitHub repos module's tables from 0134/0161 (columns from
-- 0135, 0242) adopted into mod_repos by the module host (src/lib/server/module-db-adopt.ts).
--
-- What it contracts, and why only now: the compatibility views public.repo_source_tokens,
-- public.repo_sources and public.repo_source_files the adoption left for a rollback to a
-- pre-adoption core. This file is a contract migration, so it moves the downgrade floor to (at
-- least) the adoption release: no core that reads public.repo_* can run after it. No foreign key to
-- "user" to drop: the repos tables never had one (added_by is a plain member id).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - src/routes/(nucleus)/drive/+layout.server.ts: the Drive header's repo count still reads
--    public.repo_sources (through the view) on the app pool. It must read it from the repos module
--    first (a published read: a port or a repos.* read tool that answers while repos is switched
--    off too, as the header does today); dropping the view without that breaks every Drive page.
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (a skipped-release box adopts after this
--    ran), as for recap's contract step.
--  - src/lib/server/export/company/rules.ts keeps its repo_* rules (the export reads adopted tables
--    by their old names through adoptedTableNames()).
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['repo_source_files', 'repo_sources', 'repo_source_tokens'] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
