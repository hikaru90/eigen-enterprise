-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved website onto the SDK (its 0072/0085/0093/0095 tables adopted into
-- mod_website by the module host, src/lib/server/module-db-adopt.ts).
--
-- What it contracts, and why only now:
--  The compatibility views public.website_content, website_contact, github_connection,
--  github_app_links, github_connected_repos and website_services the adoption left for a rollback to a
--  pre-adoption core. This file is a contract migration, so it moves the downgrade floor to (at least)
--  the adoption release.
--
-- NOT contracted here: website_services.mail_key_id → user_api_key (ON DELETE SET NULL, from 0099).
-- Revoking or deleting an app's mail key clears it through that FK, and the SDK has no API-key
-- lifecycle hook to replace it; it stays until one exists. None of these tables references "user",
-- so there is no member FK to drop (website has no memberRemoved hook).
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public, nothing is dropped then).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt website's tables WITHOUT leaving a view (as for recap's contract step).
--  - src/lib/server/onboarding/assisted.ts (the welcome's "company already has a website" check) reads
--    website_content and github_app_links through the views: move it onto a website read (a port or a
--    registry read tool) first.
--  - src/lib/server/db/website.schema.ts, website-services.schema.ts, github.schema.ts: delete once
--    nothing in the core reads them (assisted.ts above; the generated host surface).
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'website_services',
		'github_connected_repos',
		'github_app_links',
		'github_connection',
		'website_contact',
		'website_content'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
