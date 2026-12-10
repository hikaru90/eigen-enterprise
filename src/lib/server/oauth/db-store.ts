import type { OAuthAppRow, OAuthAppStore } from './apps'
import type { GrantRow, OAuthStore, StateRow } from './store'
import { and, eq, lt } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { oauthApp, oauthGrants, oauthStates } from '$lib/server/db/oauth.schema'

/** OAuthStore over Postgres (migration 0255; company-level tables, no RLS: the service decides). */

const byKey = (moduleId: string, ownerId: string, provider: GrantRow['provider']) =>
  and(eq(oauthGrants.moduleId, moduleId), eq(oauthGrants.ownerId, ownerId), eq(oauthGrants.provider, provider))

export function dbOAuthStore(db: AppDatabase): OAuthStore {
  return {
    async grant(moduleId, ownerId, provider) {
      const [r] = await db.select().from(oauthGrants).where(byKey(moduleId, ownerId, provider)).limit(1)
      return (r as GrantRow | undefined) ?? null
    },
    async saveGrant(row) {
      const { id: _id, createdAt: _c, moduleId: _m, ownerId: _o, provider: _p, ...replace } = row
      const [out] = await db
        .insert(oauthGrants)
        .values(row)
        .onConflictDoUpdate({ target: [oauthGrants.moduleId, oauthGrants.ownerId, oauthGrants.provider], set: replace })
        .returning()
      return out as GrantRow
    },
    async insertGrantIfAbsent(row) {
      const out = await db.insert(oauthGrants).values(row).onConflictDoNothing().returning({ id: oauthGrants.id })
      return out.length > 0
    },
    async updateGrantTokens(id, patch) {
      const out = await db.update(oauthGrants).set(patch).where(eq(oauthGrants.id, id)).returning({ id: oauthGrants.id })
      if (out.length === 0) throw new Error(`oauth grant ${id} not found`)
    },
    async deleteGrant(moduleId, ownerId, provider) {
      const out = await db.delete(oauthGrants).where(byKey(moduleId, ownerId, provider)).returning({ id: oauthGrants.id })
      return out.length > 0
    },
    async putState(row: StateRow) {
      await db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()))
      await db.insert(oauthStates).values(row)
    },
    async takeState(state, now) {
      const [r] = await db.delete(oauthStates).where(eq(oauthStates.state, state)).returning()
      return r && r.expiresAt > now ? (r as StateRow) : null
    },
  }
}

/** OAuthAppStore over Postgres (Settings → Sign-in apps, migration 0265). */
export function dbOAuthAppStore(db: AppDatabase): OAuthAppStore {
  return {
    async get(provider) {
      const [r] = await db.select().from(oauthApp).where(eq(oauthApp.provider, provider)).limit(1)
      return (r as OAuthAppRow | undefined) ?? null
    },
    async put(row) {
      const { provider: _p, ...replace } = row
      await db.insert(oauthApp).values(row).onConflictDoUpdate({ target: oauthApp.provider, set: replace })
    },
    async remove(provider) {
      const out = await db.delete(oauthApp).where(eq(oauthApp.provider, provider)).returning({ provider: oauthApp.provider })
      return out.length > 0
    },
  }
}
