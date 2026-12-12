-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved messages onto the SDK (its 0108/0111/0205/0208 tables adopted into
-- mod_messages by the module host, src/lib/server/module-db-adopt.ts).
--
-- What it contracts: the compatibility views public.message_* and public.messages the adoption left
-- for a rollback to a pre-adoption core. No foreign key to "user" exists on these tables (member ids
-- are plain text), so there is nothing else to drop and no member lifecycle hook to wait for. This
-- file is a contract migration, so it moves the downgrade floor to (at least) the adoption release.
--
-- NOT READY until the core stops reading these tables by their company-schema names (each one must
-- read through a Messages port first, or the floor moves with the job half done):
--  - src/lib/server/access/db-store.ts (does a channel / Messages folder exist),
--  - src/lib/server/patterns/message-activity.ts (the digest's channel activity),
--  - src/lib/server/llm/stt-writing-samples.ts (a person's latest messages as speech samples),
--  - src/lib/server/export/company/rules.ts (DM rules of the company export),
--  - src/lib/server/db/coworkers.schema.ts / coworker-events.schema.ts (the co-workers' foreign keys
--    to messages and message_conversations: they follow the tables, but drizzle-kit reads them from
--    src/lib/server/db/messages.schema.ts, which goes in the same commit).
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (the tables are still in public, nothing is a view, nothing is dropped).
--
-- Same commit, code side:
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (shared with recap's contract step).
--  - schema.ts in hikaru90/ee-mod-messages (its own repo, pinned in modules.lock.json; a new release of it): drop the compatibility-view note.
DO $$
DECLARE
	t text;
BEGIN
	-- Dependents first (the views have no dependencies among themselves; the FK order is for readers).
	FOREACH t IN ARRAY ARRAY[
		'message_embeddings',
		'message_mentions',
		'message_drive_folders',
		'message_attachments',
		'message_reactions',
		'message_events',
		'messages',
		'message_conversation_members',
		'message_conversations'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
