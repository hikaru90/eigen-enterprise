-- ee:contract
-- PREPARED FOR THE NEXT RELEASE — NOT APPLIED (drizzle/next-release/README.md). Ships one release
-- after the expand step that moved calendar onto the SDK (its 0138/0140/0185/0212/0237/0252 tables
-- adopted into mod_calendar by the module host, src/lib/server/module-db-adopt.ts; members.remove calls
-- calendar's lifecycle.memberRemoved, which anonymizes the member's attendee rows).
--
-- What it contracts, and why only now:
--  - The compatibility views public.calendar_* the adoption left for a rollback to a pre-adoption core.
--    This file is a contract migration, so it moves the downgrade floor to (at least) the adoption
--    release: no core that reads public.calendar_* (the security check's booking pages, the GDPR scrub
--    of attendee rows, the iCalendar export) can run after it.
--
-- NOT contracted here: no calendar table references "user" (nothing cascaded from it; nothing to drop).
-- calendar_proposals.mailbox_id / message_id and calendar_mail_invites.mailbox_id / message_id keep
-- their FKs into Email's mailboxes / inbox_messages (ON DELETE CASCADE, 0140/0252): deleting a mailbox
-- or a mail drops its proposals and invitations through them, and Email (core) has no event a module
-- could follow instead yet. They stay until one exists (plan/progress.md, calendar on the SDK).
--
-- Written for either place of the tables: a box that skips a release runs this before the module host
-- has adopted them (then the tables are still in public, not views, and nothing is dropped).
--
-- Same commit, code side (or the floor moves with the job half done):
--  - module-db-adopt.ts: adopt WITHOUT leaving a view (as for recap's contract step).
--  - standard-live.ts (iCalendar export): read mod_calendar.calendar_events / calendar_attendees only.
--  - export/company/rules.ts: the calendar_attendees and calendar_bookings rules' subqueries name
--    calendar_events unqualified (they read the view until then): qualify them as mod_calendar.calendar_events.
DO $$
DECLARE
	t text;
BEGIN
	FOREACH t IN ARRAY ARRAY[
		'calendar_sync_outbox',
		'calendar_oauth_states',
		'calendar_bookings',
		'calendar_booking_pages',
		'calendar_mail_invites',
		'calendar_proposals',
		'calendar_reminders_sent',
		'calendar_company_settings',
		'calendar_preferences',
		'calendar_attendees',
		'calendar_events',
		'calendar_connections'
	] LOOP
		IF EXISTS (
			SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname = 'public' AND c.relname = t AND c.relkind = 'v'
		) THEN
			EXECUTE format('DROP VIEW public.%I', t);
		END IF;
	END LOOP;
END $$;
