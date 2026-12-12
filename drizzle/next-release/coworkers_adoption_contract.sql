-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved the AI co-workers onto the SDK (their 0170/0173/0176/0177 tables
-- adopted into mod_coworkers by the module host, src/lib/server/module-db-adopt.ts; members.remove
-- calls co-workers' lifecycle.memberRemoved).
--
-- What it contracts, and why only now:
--  1. The foreign keys from the co-workers' tables to "user": coworker_rhythm.coworker_user_id,
--     coworker_run.coworker_user_id (CASCADE) and .requested_by_user_id (SET NULL),
--     coworker_run_notice.user_id, coworker_event_subscription.coworker_user_id and
--     coworker_event_observation.coworker_user_id (CASCADE). A module holds no reference into the core
--     (R4); a removed member's rows go through co-workers' memberRemoved hook instead. Dropping them
--     before every core in the field runs that hook would leave a removed member's rows behind.
--  2. The compatibility views public.coworker_* the adoption left for a rollback to a pre-adoption
--     core. This moves the downgrade floor to (at least) the adoption release.
--
-- NOT contracted here: the FKs into other owners' tables — coworker_rhythm.target_conversation_id and
-- coworker_run.conversation_id / thread_root_id / trigger_message_id / coworker_event_route and
-- _observation.conversation_id (Messages), coworker_run.task_id (Memory's assigned_tasks),
-- coworker_event_observation.decision_id (decision_log). They stay until those owners publish an
-- event a hook could follow (as calendar's FKs into Email). NOT touched either: coworker_profile,
-- org_position, org_position_report — they stay core (plan/progress.md, co-workers step 1).
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public). The FKs are found by what they reference.
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (as for recap's contract step).
--  - src/lib/server/traces/source-reader.ts: read mod_coworkers.coworker_run (it reads public.coworker_run,
--    the view, today).
--  - schema.ts in hikaru90/ee-mod-coworkers (its own repo, pinned in modules.lock.json; a new release of it): drop the FK note for the "user" references.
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
		   AND c.relname IN ('coworker_rhythm', 'coworker_run', 'coworker_run_notice', 'coworker_event_subscription', 'coworker_event_observation')
		   AND n.nspname IN ('public', 'mod_coworkers')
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
		'coworker_event_observation',
		'coworker_event_route',
		'coworker_event_subscription',
		'coworker_run_notice',
		'coworker_run',
		'coworker_rhythm'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
