import type { GrantRow } from './store'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbOAuthStore } from './db-store'

/** The host OAuth tables against real Postgres (migration 0255). Skipped without DATABASE_URL. */

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('host OAuth store (Postgres)', () => {
  let sql: postgres.Sql
  let db: AppDatabase
  const owner = `pg-spec-${randomUUID()}`
  const grant = (over: Partial<GrantRow> = {}): GrantRow => ({
    id: randomUUID(),
    moduleId: 'search-console',
    ownerId: owner,
    provider: 'google',
    scopes: ['openid', 'email', 'https://www.googleapis.com/auth/webmasters.readonly'],
    accountEmail: 'ana@example.com',
    refreshTokenSealed: 'sealed-r1',
    accessTokenSealed: 'sealed-a1',
    accessExpiresAt: new Date('2026-12-04T13:00:00Z'),
    createdAt: new Date('2026-12-04T12:00:00Z'),
    updatedAt: new Date('2026-12-04T12:00:00Z'),
    via: 'own',
    ...over,
  })

  beforeAll(async () => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
    db = drizzle(sql) as unknown as AppDatabase
  })

  afterAll(async () => {
    await sql`DELETE FROM oauth_grants WHERE owner_id = ${owner}`
    await sql`DELETE FROM oauth_states WHERE owner_id = ${owner}`
    await sql.end()
  })

  it('saves, replaces on reconnect (keeping id and createdAt), refreshes tokens, deletes', async () => {
    const store = dbOAuthStore(db)
    const first = await store.saveGrant(grant())
    expect(first.scopes).toEqual(['openid', 'email', 'https://www.googleapis.com/auth/webmasters.readonly'])
    const again = await store.saveGrant(grant({ refreshTokenSealed: 'sealed-r2', createdAt: new Date('2026-12-05T00:00:00Z') }))
    expect(again.id).toBe(first.id)
    expect(again.createdAt).toEqual(first.createdAt)
    expect(again.refreshTokenSealed).toBe('sealed-r2')
    await store.updateGrantTokens(first.id, { accessTokenSealed: 'sealed-a2', accessExpiresAt: new Date('2026-12-04T14:00:00Z'), updatedAt: new Date() })
    expect((await store.grant('search-console', owner, 'google'))?.accessTokenSealed).toBe('sealed-a2')
    expect(await store.grant('calendar', owner, 'google')).toBeNull()
    expect(await store.deleteGrant('search-console', owner, 'google')).toBe(true)
    expect(await store.deleteGrant('search-console', owner, 'google')).toBe(false)
  })

  it('insertGrantIfAbsent never overwrites', async () => {
    const store = dbOAuthStore(db)
    const row = grant({ moduleId: 'calendar' })
    expect(await store.insertGrantIfAbsent(row)).toBe(true)
    expect(await store.insertGrantIfAbsent({ ...row, id: randomUUID(), refreshTokenSealed: 'other' })).toBe(false)
    expect((await store.grant('calendar', owner, 'google'))?.refreshTokenSealed).toBe('sealed-r1')
  })

  it('takes a state once and not after it expired', async () => {
    const store = dbOAuthStore(db)
    const base = {
      moduleId: 'search-console',
      ownerId: owner,
      provider: 'google' as const,
      scopes: ['openid'],
      codeVerifier: 'v',
      redirectUri: 'https://os.example.com/api/oauth/google/callback',
      returnTo: '/m/seo',
      via: 'own' as const,
    }
    const now = new Date()
    await store.putState({ ...base, state: `s-${owner}`, expiresAt: new Date(now.getTime() + 600_000) })
    expect(await store.takeState(`s-${owner}`, now)).toMatchObject({ returnTo: '/m/seo', scopes: ['openid'] })
    expect(await store.takeState(`s-${owner}`, now)).toBeNull()
    await store.putState({ ...base, state: `old-${owner}`, expiresAt: new Date(now.getTime() + 1000) })
    expect(await store.takeState(`old-${owner}`, new Date(now.getTime() + 2000))).toBeNull()
  })
})
