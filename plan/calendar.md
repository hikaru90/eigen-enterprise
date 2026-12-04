# Calendar plugin (approved direction; K1 + K2 + K3 built, K4 + K7 built for mail proposals, K5/K6 v1 built)

Source: Contribute `df14e05a` (calendar with appointments, phone reminders before a call,
company-visible vs private / "out of office") and `d8ec9006` (read agreed call appointments
out of emails, propose them, on accept add to the calendar and send the invitation).

**Owner decisions (2026-11-12):**
1. Own Calendar plugin **plus two-way sync** with Google Calendar and Microsoft 365 / Outlook.
2. Appointments found in emails are **always a proposal**: accept (or edit) → event + invitation. Nothing is added or sent on its own.
3. Calendar is a plugin like every sidebar entry (see `progress.md`, the plugin decision): `modules/calendar`, official, can be deactivated.
4. Recurring events from the start (RRULE in K1; synced calendars need it anyway).
5. New events default to **busy** (colleagues see "Busy" + time).
6. The owner registers the Google and Microsoft OAuth apps; steps in `plan/calendar-oauth-setup.md`.

## Shape

### 1. Data (one migration, number assigned when the slice starts)
- `calendar_events`: owner (member), title, notes, start/end (UTC) + the time zone it was made in, all-day, location, optional call (Calls meeting id), visibility, status (confirmed / tentative / cancelled), source (`local` / `google` / `microsoft` / `email_proposal`) + external id + etag.
- `calendar_attendees`: member or external email, role, RSVP state.
- `calendar_reminders`: minutes before, channel (push, in-app).
- `calendar_connections`: per member, provider, encrypted tokens, sync cursor (Google `syncToken`, Graph delta link), push-channel id + expiry.
- `calendar_proposals` (from email): message id, extracted fields, state (open / accepted / dismissed).
- Recurrence: RRULE on the event (+ exceptions), expanded on read. In K1.

### 2. Visibility (enforced in the store, tested like the inbox access rules)
Per event: **company** (colleagues see title + time), **busy** (colleagues see "Busy" + time), **private** (colleagues see "Out of office" + time). New events default to **busy**; a member can change their default in calendar settings. The owner and admins get no extra view of others' private details. The agent sees what the person it acts for sees.

### 3. UI (`/m/calendar`)
Day / week / month, phone-first (375 px). Create/edit dialog. Colleagues' availability side by side (free/busy only). "Join call" on events with a call; "Add a call" creates a Calls meeting. Presence shows "In a meeting" during a company-visible event.

### 4. Reminders
Web push to the installed app (`src/lib/server/push/*` exists) + an in-app toast; for a call event the reminder opens the call. Push needs the app installed on iPhone (Install app dialog exists).

### 5. Invitations
External attendees get an iCalendar invitation (iMIP: `text/calendar` METHOD:REQUEST) through company mail (Email plugin, SES). Replies (ACCEPT/DECLINE) are read from the inbox once it receives mail (`plan/email-inbox.md`). Members are invited inside the app.

### 6. Sync (per person, opt-in)
Google Calendar API and Microsoft Graph, OAuth per member with calendar scopes; incremental sync + provider push (Google watch channels, Graph subscriptions) with renewal; our event ↔ their event by external id + etag; a conflict keeps the newer change and logs both. Disconnect stops sync and keeps local copies.
**Owner steps:** register an OAuth app in Google Cloud and in Microsoft Entra (client id/secret as ee secrets, redirect URL on the console host). Google's calendar scope needs Google's app verification before it works for people outside a test list.

### 7. Appointments from emails (after the inbox ingest ships)
On each received mail in a personal inbox: the gateway (JSON schema, company provider) answers "is an appointment agreed here?" with time, time zone, participants, place/call — or nothing. A hit becomes a proposal shown on the mail and in Calendar: Accept / Edit / Dismiss. Accept creates the event and sends the invitation (§5). Only the mailbox holder sees it (inbox privacy). Never pattern-matched in code (no string heuristics).

### 8. Agent tools
`calendar.list` (as the person), `calendar.free_busy`, `calendar.propose_event` (approval-gated). The agent never accepts proposals or sends invitations itself.

## Slices (TDD, worktrees under `.claude/worktrees/`)
- **K1** data + store + visibility rules + plugin manifest.
- **K2** UI (views, dialog, availability) — after K1.
- **K3** reminders (push) + Calls link + presence "In a meeting" — after K1.
- **K4** invitations over company mail — after K1.
- **K5** Google sync, **K6** Microsoft sync — after K1, need the owner's OAuth apps.
- **K7** email → proposal — after K1 + the inbox ingest.

## Status (2026-11-13)

**K1 built** (branch `contrib/calendar`, migration `0138_calendar`):
- Tables `calendar_events` (owner, title, notes, start/end UTC + time zone, all-day, location,
  `call_id`, visibility, status, source + external id + etag, RRULE + `exdates` +
  `recurrence_ends_at`, changed instances as rows with `recurrence_id` + `original_start`),
  `calendar_attendees` (member or external email, role required/optional, RSVP) and
  `calendar_preferences` (a member's default visibility — §2's "change their default").
- Service `modules/calendar/service.ts` decides every read and write (no RLS, like Contacts):
  owner + member guests see an event in full, only the owner changes it; everyone else only
  through `freeBusy` (company → title, busy → "Busy", private → "Out of office"; cancelled and
  declined take no time); owner/admins/the agent on its own get exactly the colleague view.
- Recurrence `modules/calendar/recurrence.ts`: FREQ daily/weekly/monthly/yearly, INTERVAL,
  COUNT/UNTIL, weekly BYDAY, monthly nth weekday or BYMONTHDAY; expanded on read in the
  event's zone (DST-correct); anything else refused loud. Change/delete one instance or the
  series; a new time or rule for all events starts the series over (changed/removed instances
  are dropped — the dialog says so).
- Plugin `modules/calendar` (official, seeded on once, switchable; route `/m/calendar`, no API
  prefix) and read tools `calendar.list` (as the person) + `calendar.free_busy`.
- **For K4/K7:** `createEvent(deps, actor, input, { source: 'email_proposal', externalId })`
  takes external guests (`{ email, name? }`) — the invitation and the proposal flow build on it.

**K2 built:** `/m/calendar` day (hour grid) / week (list of days) / month (six weeks),
phone-first; event dialog (title, all-day, start/end, time zone, location, repeat, visibility
with what colleagues see, member guests, notes; this event / all events for a series; delete
asks first; guests see the event read only); colleagues' availability (`?with=`); "New events by
default" setting. Calendar sits after Calls in the sidebar.

**K7 + K4 built for the mail flow** (branch `contrib/email-proposals`, migration `0140_calendar_proposals`,
Contribute `d8ec9006`):
- **Reading.** The inbox ingest calls a `received` hook per newly stored row (not for an SNS retry's
  duplicate). A mail in the **Inbox folder of a personal mailbox** queues one `calendar_mail_proposal`
  job (user job queue, deduped per mail) for the holder — only while Calendar is on; the job skips
  itself while Calendar is off (logged). The job asks the gateway once (company provider, JSON mode,
  temperature 0, cost context `calendar_mail_proposal`, attributed to the holder): "is an appointment
  agreed here?" → title, wall start/end + IANA zone, place, call, participants — or null
  (`modules/calendar/mail-extract.ts`). Code only validates (zod schema, real zone and wall times,
  end after start, participants must be From/To/Cc addresses and never the reader; an appointment
  already over is no proposal); an unreadable answer is retried 3×, then the job fails (the queue
  retries it). No company AI provider → the job completes with one log line (ids only).
- **Shared mailboxes are not read** (decision): no single person's calendar, and an invitation would
  go out from a team address. Spam/Sent are not read either.
- **Proposal** = a `calendar_proposals` row (member, mailbox, mail, state open/accepted/dismissed,
  title, UTC start/end + zone, location, call, external guests `{email,name}`, event id, decided at).
  One per mail; deleting the mail deletes it. Only the mailbox holder sees it, and only while the
  mail is in their own personal mailbox; owner, admins and the agent see none
  (`modules/calendar/proposals.ts`).
- **UI.** On the opened mail in Email › Inbox (only while Calendar is on): Accept / Edit (→
  `/m/calendar?date=…&proposal=<id>` opens the event dialog prefilled: the link as the place, or in
  the notes beside a place; the people from the mail as external guests) / Dismiss. In Calendar:
  "From your mail" lists the open ones with the same three actions and a link to the mail.
- **Accept** claims the proposal (two accepts never both run), creates the event (`source
  email_proposal`, external id = the mail) with the external guests, then sends the invitation;
  if sending fails the event is deleted again and the proposal reopens ("nothing was added").
- **Sending path (decision):** from the holder's **own personal mailbox** through the inbox's
  raw-MIME send (`sendInvitation` in `modules/email/inbox/send.ts` → `owlery.sendMailboxMail`:
  sender check, suppression list, SES raw send, a read copy in Sent) — so replies and RSVPs come back
  to them. The mail is plain text + a `text/calendar; method=REQUEST` alternative (nodemailer
  `icalEvent`); the ICS (`modules/calendar/ics.ts`) has METHOD:REQUEST, UID `<event id>@<sender
  domain>`, DTSTAMP, UTC DTSTART/DTEND (no VTIMEZONE needed), SEQUENCE 0, ORGANIZER = the
  mailbox, ATTENDEE per external guest (RSVP=TRUE), RFC 5545 escaping and 75-octet folding.
  Member guests are not mailed (in-app). Never from a shared or disabled mailbox.
- **Wiring** between the two plugins lives outside `modules/` (modules never import each other):
  `src/lib/server/calendar/mail-proposals.ts` (the ingest hook the `/api/mail/ses-inbound` route
  hands to `inboundDeps`, the job handler, the inbox read/send adapter, `calendarOn()`).
- **Not built here:** the `calendar.propose_event` agent tool (a proposal is tied to a mail; an
  agent-made proposal needs its own approval design); RSVP replies (REPLY) read from the inbox;
  invitations for events made or changed in the dialog (REQUEST with SEQUENCE+1, CANCEL on delete);
  in-app RSVP for member guests.

**K3 built (reminders + calls on events)** (migration `0185_calendar_reminders`, Contribute `df14e05a`):
- **Reminders.** Per person `calendar_preferences.reminder_minutes` (0 / 5 / 10 / 15 / 30 / 60, null =
  off; 10 until chosen) — `calendar.settings_get`, `calendar.set_reminder`, the "Reminder" select on
  /m/calendar. The job-queue tick (every minute, while Calendar is on) sends a web push before each
  timed, not cancelled event a person owns or is a member guest of (not declined), series instances
  included; all-day events get none. Claimed per occurrence and person in `calendar_reminders_sent`
  (none twice; a failed push gives its claim back; a late tick still reminds within 5 min). Text in
  the person's UI language (en/de) and zone (`modules/calendar/reminders.ts`,
  `src/lib/server/calendar/reminders-live.ts`). For an event with a call the push opens the call.
- **Calls on events.** `calendar.add_call` (external: books a Calls meeting for the event's slot via
  Calls' own schedule — colleagues invited, guests outside get the call link by email — or links a
  call the person is in, `call_id`, or another provider's link) and `calendar.remove_call` (unlinks;
  the meeting stays booked). Dialog: "With a video call" on a new event, Add a video call / Remove
  call / Join call on a saved one, Join for guests. `EventDto.joinUrl` = `/calls/<id>`. Port
  `CalendarCallsPort` wired outside modules/ (`src/lib/server/calendar/calls-port.ts`).
- **Decisions:** only timed events that don't repeat carry a call (a booked meeting has one slot);
  while an event has a call its time and repeat rule can't change (fails loud: remove the call, move,
  add again) — Calls has no "move a meeting" yet; deleting an event only drops the link.

**K5 + K6 v1 built (two-way sync, round 5 W4, migration `0235_calendar_sync`, Calendar 1.1.0):**
- **Connect** per member: `calendar.connect_start` → the provider's sign-in URL (authorization code +
  PKCE S256, state one use / 10 min in `calendar_oauth_states`) → `/api/calendar/oauth/<provider>/callback`
  exchanges the code; refresh + access tokens sealed in `calendar_connections` (AES-GCM, key derived from
  TENANT_MASTER_KEY for this purpose, AAD = connection + column). A link opened by another signed-in
  person is refused. `calendar.connections_list` (status, account, last sync, error, which providers the
  company configured), `calendar.sync_now`, `calendar.disconnect` (sync stops, tokens deleted, events stay
  as local copies). Not configured → `CalendarError('not_configured')` (503) naming the missing settings
  (`plan/calendar-oauth-setup.md`). UI: "Google & Microsoft calendars" in /m/calendar's side panel, a
  client of the same calls (ui-parity).
- **Pull:** Google `events.list` (primary, `singleEvents`, `showDeleted`, first read from 30 days back,
  then `syncToken`; 410 → full read over); Graph `me/calendarView/delta` (30 days back to 365 ahead, UTC,
  `nextLink` then `deltaLink`; 410/syncStateNotFound → over). Up to 5 pages per pass, cursor saved per page.
  Pulled events: `source` google/microsoft + `external_id`/`etag`, plus the new sync columns
  (`sync_connection_id`, `sync_external_id`, `sync_etag`, `sync_remote_updated_at`); cancelled/removed →
  deleted locally; our own write echoed back (same etag) is skipped.
- **Push:** the service tells a hook (`CalendarDeps.sync`) after create/change and before delete; the
  change is queued in `calendar_sync_outbox` for the connection the event is mirrored to, or a new event
  for the member's first connection. The pass drains up to 50 entries: POST / PATCH with If-Match / DELETE.
- **Conflicts:** the newer change wins (local `updated_at` vs the provider's last-modified): a 412 on
  push reads theirs and compares; an incoming change meeting a pending local one compares; deleted there
  but changed here → created again. Each conflict is logged (`[calendar-sync] conflict` + kernel event
  `calendar.sync_conflict`, ids and both stamps only).
- **When:** Calendar's module tick on the job-queue tick (while Calendar is on) starts one pass in the
  background if none runs (never holds the tick); a pass takes up to 20 connections not synced in the last
  3 minutes (**polling every 3 min; provider push channels not built**). A failing connection is marked
  `error` with the provider's message and never stops the others.
- **Decisions (v1):** only events that don't repeat are pushed (a local series or one changed instance
  stays local); provider series arrive as their occurrences (plain events, editable and pushed back per
  occurrence); guests/attendees are not synced; only the primary calendar; a member with both providers
  pushes new local events to the one connected first; a pulled event keeps the member's visibility once
  they change it (new ones: private/confidential → private, else busy).
- **v2:** Google watch channels / Graph subscriptions (the `push_channel_*` columns exist, unused);
  repeating series both ways (RRULE mapping); attendees + RSVP; choosing which calendars to sync and
  where new events go; a conflict list in the UI.

**Still open:**
- **K3** (rest): in-app toast for reminders; presence "In a meeting"; calls on repeating events (one
  meeting per occurrence); moving an event with its call (needs a Calls reschedule); guests changed
  after the call was booked don't change the call's invitees.
- **K4** (rest): invitations for events made or changed in the dialog (REQUEST with a higher
  SEQUENCE on change, CANCEL on delete), RSVP replies (iMIP REPLY) read from the inbox into
  `calendar_attendees.rsvp`, in-app RSVP for member guests (the `rsvp` column exists; no UI or
  service call yet).
- **K5/K6** v2 (see above): provider push channels, series both ways, attendees.
- **K7** (rest): the `calendar.propose_event` (approval-gated) agent tool; proposals for mail in
  shared mailboxes if the owner wants them (needs a "whose calendar" rule).
- "This and following events" for a series (not built: this event / all events only).
- External guests can't be added in the dialog yet (kept when editing; the service takes them).

## Open (owner)
1. Group/shared calendars (a team, a room) — needed?
