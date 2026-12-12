import type { IcsEvent, VcfContact } from './formats'
import type { StandardSource, StdAttachment, StdCalendar, StdMailbox, StdMessage } from './standard'
import type postgres from 'postgres'

/**
 * The live StandardSource: the company database through the export's admin
 * connection, raw received mail from the inbound bucket (the same S3 read as
 * attachment downloads, modules/email/inbox/live.ts). Privacy is applied in
 * standard.ts and formats.ts from the columns read here; personal mailboxes'
 * messages are never even selected.
 */

type MsgRow = Omit<StdMessage, 'from' | 'to' | 'cc' | 'bcc'> & { from: unknown; to: unknown; cc: unknown; bcc: unknown }

const people = (v: unknown) => (Array.isArray(v) ? v : []) as StdMessage['to']

export function liveStandardSource(sql: postgres.Sql): StandardSource {
  // Calendar's tables: the calendar module adopts them into mod_calendar when the host provisions it
  // (src/lib/server/module-db-adopt.ts); before that they are still the company schema's. Read from
  // the catalog, like the contacts below.
  // The name, not the sql(...) fragment: an async function cannot return the thenable fragment.
  const calendarTable = async (table: 'calendar_events' | 'calendar_attendees'): Promise<string> => {
    // the catalog (pg_class), not to_regclass: to_regclass needs USAGE on the schema, and a mod_<id> schema the app role cannot use yet (not adopted) made it throw.
    const [{ adopted }] = await sql<{ adopted: boolean }[]>`SELECT EXISTS (SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mod_calendar' AND c.relname = ${table}) AS adopted`
    return adopted ? `mod_calendar.${table}` : table
  }
  let rawDeps: Promise<{ get: (key: string) => Promise<Uint8Array> }> | null = null
  const raw = () =>
    (rawDeps ??= (async () => {
      const { downloadDeps } = await import('../../../core-modules/email/inbox/live')
      const deps = await downloadDeps()
      const bucket = await deps.bucket()
      return { get: (key: string) => deps.raw.getRaw(bucket, key) }
    })())

  return {
    mailboxes: () =>
      sql<StdMailbox[]>`
        SELECT mb.id, mb.kind, mb.display_name AS "displayName",
          (SELECT a.address FROM mailbox_addresses a WHERE a.mailbox_id = mb.id ORDER BY a.is_primary DESC, a.address LIMIT 1) AS address
        FROM mailboxes mb ORDER BY mb.created_at, mb.id`,
    messages: async function* (mailboxId) {
      const cursor = sql<MsgRow[]>`
        SELECT im.id, im.folder, im.received_at AS "receivedAt", im.message_id AS "messageId", im.in_reply_to AS "inReplyTo",
          im.references, im.from, im.to, im.cc, im.bcc, im.subject, im.text_body AS "textBody", im.html_body AS "htmlBody",
          im.raw_s3_key AS "rawS3Key"
        FROM inbox_messages im JOIN mailboxes mb ON mb.id = im.mailbox_id
        WHERE im.mailbox_id = ${mailboxId} AND mb.kind = 'shared'
        ORDER BY im.received_at, im.id`.cursor(100)
      for await (const rows of cursor) {
        yield rows.map((r) => ({ ...r, from: r.from as StdMessage['from'], to: people(r.to), cc: people(r.cc), bcc: people(r.bcc) }))
      }
    },
    attachments: (messageId) =>
      sql<StdAttachment[]>`
        SELECT id, part_index AS "partIndex", filename, checksum, blocked
        FROM inbox_attachments WHERE message_id = ${messageId} ORDER BY part_index`,
    raw: async (key) => (await raw()).get(key),
    calendars: async () =>
      sql<StdCalendar[]>`
        SELECT DISTINCT ev.owner_id AS "ownerId", COALESCE(NULLIF(u.email, ''), u.name, ev.owner_id) AS label
        FROM ${sql(await calendarTable('calendar_events'))} ev LEFT JOIN "user" u ON u.id = ev.owner_id ORDER BY 2, 1`,
    events: async (ownerId) => {
      const [eventsTable, attendeesTable] = [await calendarTable('calendar_events'), await calendarTable('calendar_attendees')]
      const events = await sql<Omit<IcsEvent, 'attendees'>[]>`
        SELECT id, title, notes, location, starts_at AS "startsAt", ends_at AS "endsAt", time_zone AS "timeZone",
          all_day AS "allDay", visibility, status, rrule, exdates, recurrence_id AS "recurrenceId",
          original_start AS "originalStart", created_at AS "createdAt", updated_at AS "updatedAt"
        FROM ${sql(eventsTable)} WHERE owner_id = ${ownerId} ORDER BY starts_at, id`
      // Guests only of company-visible events: a private event's attendees are its owner's.
      const open = events.filter((e) => e.visibility === 'company').map((e) => e.id)
      const attendees = open.length
        ? await sql<{ eventId: string; name: string | null; email: string | null; role: string; rsvp: string }[]>`
            SELECT a.event_id AS "eventId", COALESCE(a.name, u.name) AS name, COALESCE(a.email, u.email) AS email, a.role, a.rsvp
            FROM ${sql(attendeesTable)} a LEFT JOIN "user" u ON u.id = a.member_id
            WHERE a.event_id IN ${sql(open)} ORDER BY a.created_at, a.id`
        : []
      return events.map((e) => ({ ...e, attendees: attendees.filter((a) => a.eventId === e.id) }))
    },
    contacts: async function* () {
      // Where the table is now: the contacts module adopts it into mod_contacts when the host provisions
      // the module (src/lib/server/module-db-adopt.ts); before that (a box whose module never loaded) it
      // is still the company schema's. Read from the catalog, like the export plan's adoptedTableNames.
      // the catalog (pg_class), not to_regclass: to_regclass needs USAGE on the schema, and a mod_<id> schema the app role cannot use yet (not adopted) made it throw.
      const [{ adopted }] = await sql<{ adopted: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'mod_contacts' AND c.relname = 'contacts') AS adopted`
      const table = adopted ? sql('mod_contacts.contacts') : sql('contacts')
      const cursor = sql<VcfContact[]>`
        SELECT id, name, organisation, title, channels, tags, met_how AS "metHow", why_relevant AS "whyRelevant",
          next_step AS "nextStep", updated_at AS "updatedAt"
        FROM ${table} ORDER BY created_at, id`.cursor(500)
      for await (const rows of cursor) yield rows
    },
    now: () => new Date(),
  }
}
