import type { ConnectHubStore, CountKind, RelayHandoff, RelayState } from './store'
import { and, eq, gt, lte, sql } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import type * as schema from './schema'
import { connectHubDaily, connectHubHandoff, connectHubState } from './schema'

/** The relay's tables in Postgres (schema.ts; created by core migration 0267). */
export type ConnectHubDb = PostgresJsDatabase<typeof schema>

/** ConnectHubStore over Postgres (migration 0267; company-level tables of the makers' instance, no RLS). */
export function dbConnectHubStore(db: ConnectHubDb): ConnectHubStore {
  return {
    async insertState(row) {
      await db.insert(connectHubState).values(row)
    },
    async takeState(id) {
      const [row] = await db.delete(connectHubState).where(eq(connectHubState.id, id)).returning()
      if (!row) return null
      const out: RelayState = {
        id: row.id,
        installId: row.installId,
        provider: row.provider,
        scopes: row.scopes,
        returnTo: row.returnTo,
        verifierSealed: row.verifierSealed,
        expiresAt: row.expiresAt,
      }
      return out
    },
    async insertHandoff(row) {
      await db.insert(connectHubHandoff).values(row)
    },
    async takeHandoff(id, installId, now) {
      // One statement: two redeems of the same id can't both get it.
      const [row] = await db
        .delete(connectHubHandoff)
        .where(and(eq(connectHubHandoff.id, id), eq(connectHubHandoff.installId, installId), gt(connectHubHandoff.expiresAt, now)))
        .returning()
      if (!row) return null
      const out: RelayHandoff = { id: row.id, installId: row.installId, provider: row.provider, payloadSealed: row.payloadSealed, expiresAt: row.expiresAt }
      return out
    },
    async sweep(now) {
      const s = await db.delete(connectHubState).where(lte(connectHubState.expiresAt, now)).returning({ id: connectHubState.id })
      const h = await db.delete(connectHubHandoff).where(lte(connectHubHandoff.expiresAt, now)).returning({ id: connectHubHandoff.id })
      return { states: s.length, handoffs: h.length }
    },
    async count(day, kind) {
      await db
        .insert(connectHubDaily)
        .values({ day, kind, count: 1 })
        .onConflictDoUpdate({ target: [connectHubDaily.day, connectHubDaily.kind], set: { count: sql`${connectHubDaily.count} + 1` } })
    },
    async counts(day) {
      const rows = await db.select().from(connectHubDaily).where(eq(connectHubDaily.day, day))
      const out: Record<CountKind, number> = { start: 0, redeem: 0, refresh: 0, failure: 0 }
      for (const r of rows) out[r.kind] = r.count
      return out
    },
  }
}
