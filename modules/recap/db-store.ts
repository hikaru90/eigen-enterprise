import type { ClaimInput, RecapDelivery, RecapStore } from './types'
import { and, desc, eq, gte, inArray, lt, or, sql } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type * as schema from './schema'
import { recapCompanySettings, recapDeliveries, recapMemberSettings } from './schema'
import { MAX_ATTEMPTS } from './types'

/** The recap's tables in Postgres (schema.ts): in mod_recap, on the module's own connection (ctx.data.db()). */
export type RecapDb = PostgresJsDatabase<typeof schema>

type Row = typeof recapDeliveries.$inferSelect

const toDelivery = (r: Row): RecapDelivery => ({
  id: r.id,
  memberId: r.memberId,
  day: r.localDay,
  timeZone: r.timeZone,
  windowStart: r.windowStart,
  windowEnd: r.windowEnd,
  status: r.status,
  body: r.body,
  attempts: r.attempts,
  error: r.error,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

export function dbRecapStore(db: RecapDb): RecapStore {
  return {
    async memberChoices(ids) {
      if (ids.length === 0) return new Map()
      const rows = await db
        .select({ memberId: recapMemberSettings.memberId, enabled: recapMemberSettings.enabled })
        .from(recapMemberSettings)
        .where(inArray(recapMemberSettings.memberId, ids))
      return new Map(rows.map((r) => [r.memberId, r.enabled]))
    },
    async setMemberEnabled(memberId, enabled, at) {
      await db
        .insert(recapMemberSettings)
        .values({ memberId, enabled, updatedAt: at })
        .onConflictDoUpdate({ target: recapMemberSettings.memberId, set: { enabled, updatedAt: at } })
    },
    async companyTimeZone() {
      const [row] = await db
        .select({ timeZone: recapCompanySettings.timeZone })
        .from(recapCompanySettings)
        .where(eq(recapCompanySettings.id, 'company'))
        .limit(1)
      return row?.timeZone ?? null
    },
    async setCompanyTimeZone(timeZone, actorId, at) {
      await db
        .insert(recapCompanySettings)
        .values({ id: 'company', timeZone, updatedBy: actorId, updatedAt: at })
        .onConflictDoUpdate({ target: recapCompanySettings.id, set: { timeZone, updatedBy: actorId, updatedAt: at } })
    },
    async ofDay(memberId, day) {
      const [row] = await db
        .select()
        .from(recapDeliveries)
        .where(and(eq(recapDeliveries.memberId, memberId), eq(recapDeliveries.localDay, day)))
        .limit(1)
      return row ? toDelivery(row) : null
    },
    async lastFinishedBefore(memberId, day) {
      const [row] = await db
        .select()
        .from(recapDeliveries)
        .where(
          and(
            eq(recapDeliveries.memberId, memberId),
            lt(recapDeliveries.localDay, day),
            or(eq(recapDeliveries.status, 'sent'), eq(recapDeliveries.status, 'empty')),
          ),
        )
        .orderBy(desc(recapDeliveries.windowEnd))
        .limit(1)
      return row ? toDelivery(row) : null
    },
    async claim(input: ClaimInput) {
      // Insert the day pending; on the unique key, take it back only when it failed with attempts
      // left. One statement, so two ticks (or two processes) cannot both hold the day.
      const [row] = await db
        .insert(recapDeliveries)
        .values({
          memberId: input.memberId,
          localDay: input.day,
          timeZone: input.timeZone,
          windowStart: input.windowStart,
          windowEnd: input.windowEnd,
          status: 'pending',
          attempts: 1,
          createdAt: input.at,
          updatedAt: input.at,
        })
        .onConflictDoUpdate({
          target: [recapDeliveries.memberId, recapDeliveries.localDay],
          set: { status: 'pending', attempts: sql`${recapDeliveries.attempts} + 1`, updatedAt: input.at },
          setWhere: and(eq(recapDeliveries.status, 'failed'), lt(recapDeliveries.attempts, MAX_ATTEMPTS)),
        })
        .returning()
      return row ? toDelivery(row) : null
    },
    async finish(id, outcome, at) {
      await db
        .update(recapDeliveries)
        .set({ status: outcome.status, body: outcome.body, error: null, updatedAt: at })
        .where(eq(recapDeliveries.id, id))
    },
    async fail(id, error, at) {
      await db.update(recapDeliveries).set({ status: 'failed', error, updatedAt: at }).where(eq(recapDeliveries.id, id))
    },
    async forgetMember(memberId) {
      return db.transaction(async (tx) => {
        const settings = await tx.delete(recapMemberSettings).where(eq(recapMemberSettings.memberId, memberId)).returning({ id: recapMemberSettings.memberId })
        const deliveries = await tx.delete(recapDeliveries).where(eq(recapDeliveries.memberId, memberId)).returning({ id: recapDeliveries.id })
        return { settings: settings.length, deliveries: deliveries.length }
      })
    },
    async newestSent(memberId, since) {
      const [row] = await db
        .select()
        .from(recapDeliveries)
        .where(and(eq(recapDeliveries.memberId, memberId), eq(recapDeliveries.status, 'sent'), gte(recapDeliveries.createdAt, since)))
        .orderBy(desc(recapDeliveries.createdAt))
        .limit(1)
      return row ? toDelivery(row) : null
    },
  }
}
