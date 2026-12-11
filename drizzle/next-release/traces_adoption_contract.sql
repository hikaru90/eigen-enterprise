-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step of 2026-12-11 (traces' 0201/0204 tables adopted into mod_traces by the module
-- host, src/lib/server/module-db-adopt.ts).
--
-- What it contracts, and why only now: the compatibility views public.trace_* the adoption left for a
-- rollback to a pre-adoption core (which reads and writes them on the app pool). This file is a
-- contract migration, so it moves the downgrade floor to (at least) the adoption release: no core
-- that reads public.trace_* can run after it. There is no foreign key to "user" to drop (traces'
-- tables never had one; trace_share_settings.updated_by is a plain member id).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (a skipped-release box adopts after this ran),
--    and treat "mod table, no public view" as the normal adopted state (shared with recap's step).
--  - src/routes/e2e/traces-phone-home.e2e.ts: it seeds public.trace_* through the views today; point
--    it at mod_traces.trace_* (or at the traces.* tools).
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY['trace_share_settings', 'trace_export_cursor', 'trace_batch', 'trace_value_verdict'] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
