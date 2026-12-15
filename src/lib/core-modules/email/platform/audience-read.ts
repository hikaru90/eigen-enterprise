import { and, asc, count, eq, inArray, sql } from 'drizzle-orm'
import type { DbHandle } from '$lib/kernel/db-stores'
import type { AppDatabase } from '$lib/server/db/context'
import { mailContactLists, mailContacts } from '$lib/server/db/email-contacts.schema'
import type {
  EmailAudienceContact,
  EmailAudienceCursor,
  EmailAudienceList,
  ModuleEmailAudience,
} from '../../../../../contracts/sdk/official/email-audience'

/**
 * Email's audience, read-only, for official modules (`ctx.emailAudience`, coreApi 1.10.0; CRM C5,
 * plan/phase-crm.md §6): every list with its size, and the contacts of some lists changed after a
 * cursor. The audience service (flows/service.ts) is the only writer and moves `updated_at` on every
 * change to a contact.
 *
 * The cursor is exact: `updatedAt` is read as text with all six fractional digits of Postgres'
 * microseconds (a JS Date would cut them to milliseconds) and compared as `::timestamptz` together
 * with the id, so a page boundary between two rows of the same millisecond neither skips nor repeats
 * one. Index: mail_contacts_list_updated_idx (migration 0290).
 */

export const EMAIL_AUDIENCE_MAX_LIMIT = 500
/** changedSince answers rows last changed at least this long ago (the contract's settle window). */
export const EMAIL_AUDIENCE_SETTLE_SECONDS = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `updated_at` in UTC as ISO 8601 with microseconds: it round-trips through `::timestamptz` exactly. */
const updatedAtIso = sql<string>`to_char(${mailContacts.updatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

/** Throws on a limit outside 1–500 (no clamping) or a cursor that is not one this read handed out. */
export function assertChangedSinceArgs(cursor: EmailAudienceCursor | null, limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > EMAIL_AUDIENCE_MAX_LIMIT)
    throw new RangeError(`emailAudience.changedSince: limit must be a whole number from 1 to ${EMAIL_AUDIENCE_MAX_LIMIT}, got ${limit}`)
  if (cursor === null) return
  if (typeof cursor.id !== 'string' || !UUID.test(cursor.id))
    throw new TypeError(`emailAudience.changedSince: the cursor's id is not a contact id (${String(cursor.id)})`)
  if (typeof cursor.updatedAt !== 'string' || Number.isNaN(Date.parse(cursor.updatedAt)))
    throw new TypeError(`emailAudience.changedSince: the cursor's updatedAt is not an ISO 8601 time (${String(cursor.updatedAt)})`)
}

export function emailAudienceRead(handle: DbHandle): ModuleEmailAudience {
  const db = async (): Promise<AppDatabase> => (typeof handle === 'function' ? await handle() : handle)
  return {
    async lists(): Promise<EmailAudienceList[]> {
      const rows = await (await db())
        .select({ id: mailContactLists.id, name: mailContactLists.name, contacts: count(mailContacts.id) })
        .from(mailContactLists)
        .leftJoin(mailContacts, eq(mailContacts.listId, mailContactLists.id))
        .groupBy(mailContactLists.id)
        .orderBy(asc(mailContactLists.name), asc(mailContactLists.id))
      return rows.map((r) => ({ id: r.id, name: r.name, contacts: Number(r.contacts) }))
    },

    async changedSince(listIds, cursor, limit): Promise<EmailAudienceContact[]> {
      assertChangedSinceArgs(cursor, limit)
      // A string that is no uuid names no list: it contributes nothing, as an unknown list does.
      const ids = [...new Set(listIds.filter((id) => UUID.test(id)))]
      if (ids.length === 0) return []
      const after = cursor
        ? sql`(${mailContacts.updatedAt}, ${mailContacts.id}) > (${cursor.updatedAt}::timestamptz, ${cursor.id}::uuid)`
        : undefined
      const rows = await (await db())
        .select({
          id: mailContacts.id,
          listId: mailContacts.listId,
          email: mailContacts.email,
          firstName: mailContacts.firstName,
          lastName: mailContacts.lastName,
          status: mailContacts.status,
          updatedAt: updatedAtIso,
        })
        .from(mailContacts)
        .where(
          and(
            inArray(mailContacts.listId, ids),
            // Settled rows only: updated_at is the app's clock, so a write committing late could land
            // behind a cursor that already moved on (contracts/sdk/official/email-audience.ts).
            sql`${mailContacts.updatedAt} <= now() - make_interval(secs => ${EMAIL_AUDIENCE_SETTLE_SECONDS})`,
            after,
          ),
        )
        .orderBy(asc(mailContacts.updatedAt), asc(mailContacts.id))
        .limit(limit)
      return rows.map((r) => ({
        id: r.id,
        listId: r.listId,
        email: r.email,
        firstName: r.firstName,
        lastName: r.lastName,
        status: r.status,
        updatedAt: String(r.updatedAt),
      }))
    },
  }
}

let live: ModuleEmailAudience | undefined

/** The process's reader over companyDb() (the request's handle inside a request, the pool outside one: the CRM reads on its tick). */
export function liveEmailAudience(): ModuleEmailAudience {
  live ??= emailAudienceRead(async () => (await import('$lib/server/db')).companyDb())
  return live
}
