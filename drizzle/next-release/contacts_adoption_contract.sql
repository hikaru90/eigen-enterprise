-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved contacts onto the SDK (its 0124/0139/0145/0150 tables adopted into
-- mod_contacts by the module host, src/lib/server/module-db-adopt.ts; members.remove calls contacts'
-- lifecycle.memberRemoved).
--
-- What it contracts, and why only now:
--  1. The foreign keys contact_shares.user_id and contact_preferences.user_id → "user" (ON DELETE
--     CASCADE, from 0150). A module holds no reference into the core (R4); a removed member's share
--     rows and default go through contacts' memberRemoved hook instead. Dropping them before every core
--     in the field runs that hook would leave a removed member's rows behind (privacy) — hence one
--     release later.
--  2. The compatibility views public.contact* the adoption left for a rollback to a pre-adoption core.
--     This file is a contract migration, so it moves the downgrade floor to (at least) the adoption
--     release: no core that reads public.contacts (stt vocabulary, the vCard export) can run after it.
--
-- NOT contracted here: contact_shares.group_id → member_group (ON DELETE CASCADE, from 0150). Deleting
-- a group drops its shares through it, and the SDK has no group lifecycle hook yet to replace that (a
-- member hook only). It stays until one exists (plan/progress.md, contacts on the SDK); dropping it now
-- would leave shares of a deleted group behind ("a deleted group" in the contact's sharing).
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public). The FKs are found by what they reference, not by
-- name.
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (as for recap's contract step).
--  - standard-live.ts (vCard export): read mod_contacts.contacts only.
--  - schema.ts in hikaru90/ee-mod-contacts (its own repo, pinned in modules.lock.json; a new release of it): drop the FK note for user_id.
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
		   AND c.relname IN ('contact_shares', 'contact_preferences')
		   AND n.nspname IN ('public', 'mod_contacts')
	LOOP
		EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', r.schema, r.tbl, r.fk);
	END LOOP;
END $$;
--> statement-breakpoint
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'contact_company_settings',
		'contact_preferences',
		'contact_shares',
		'contact_next_up',
		'contact_log_entries',
		'contacts'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
