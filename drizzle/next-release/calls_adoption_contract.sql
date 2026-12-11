-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved calls onto the SDK (its 0122/0152/0157/0159/0169/0198/0271 tables
-- adopted into mod_calls by the module host, src/lib/server/module-db-adopt.ts; members.remove calls
-- Calls' lifecycle.memberRemoved, which renames a removed member's chat lines and transcript speaker).
--
-- What it contracts, and why only now:
--  1. No foreign key to "user": every FK of these tables points at "call" or call_chat_image and moved
--     with them. Nothing to drop there.
--  2. The compatibility views public.call* the adoption left for a rollback to a pre-adoption core.
--     This file is a contract migration, so it moves the downgrade floor to (at least) the adoption
--     release: no core that reads public."call" (the old members scrub, the company export's DM-call
--     filter, the calls e2e helpers) can run after it.
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public, nothing is a view, nothing is dropped).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (as for recap's contract step).
--  - src/lib/server/export/company/rules.ts: the dmCall() filter reads mod_calls."call", not "call".
--  - src/routes/e2e/calls-helpers.ts: read mod_calls."call" / mod_calls.call_participant.
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'call_recap',
		'call_chat_message',
		'call_chat_image',
		'call_brain_recap',
		'call_brain_answer',
		'call_brain_listen',
		'call_transcript_segment',
		'call_guest',
		'call_participant',
		'call'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
