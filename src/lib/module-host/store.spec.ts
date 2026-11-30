import type postgres from 'postgres'
import { describe, expect, it } from 'vitest'
import { officialModuleStore } from './store'

// The app's pool (appSql) is shared with drizzle, whose postgres-js driver turns the timestamp
// parsers off: installed_at arrives as the server's text, not a Date.
const sqlReturning = (rows: unknown[]) => (async () => rows) as unknown as postgres.Sql

describe('officialModuleStore', () => {
  it('reads installed_at as a Date when the pool hands back timestamp text', async () => {
    const store = officialModuleStore(
      sqlReturning([
        {
          id: 'hello',
          version: '0.2.0',
          previous_version: '0.1.0',
          installed_at: '2026-11-30 12:00:00.123+00',
          installed_by: 'u1',
        },
      ]),
    )
    const [rec] = await store.list()
    expect(rec.installedAt).toBeInstanceOf(Date)
    expect(rec.installedAt.toISOString()).toBe('2026-11-30T12:00:00.123Z')
    expect((await store.get('hello'))?.installedAt.toISOString()).toBe('2026-11-30T12:00:00.123Z')
  })

  it('fails loud on an installed_at that is not a time', async () => {
    const store = officialModuleStore(
      sqlReturning([
        {
          id: 'hello',
          version: '0.1.0',
          previous_version: null,
          installed_at: 'soon',
          installed_by: null,
        },
      ]),
    )
    await expect(store.list()).rejects.toThrow(/installed_at/)
  })
})
