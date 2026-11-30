import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { findActiveVisualTokens } from './active-visual-set'

/** The core's read of the active visual set against real Postgres. Skipped without DATABASE_URL; every write is rolled back. */

const url = process.env.DATABASE_URL?.trim()
class Rollback extends Error {}

describe.skipIf(!url)('findActiveVisualTokens (Postgres)', () => {
  let client: postgres.Sql
  let db: AppDatabase

  beforeAll(() => {
    client = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
    db = drizzle(client) as unknown as AppDatabase
  })
  afterAll(async () => {
    await client.end()
  })

  /** Runs `body` in a transaction that is always rolled back. */
  async function inRolledBack(body: (tx: AppDatabase) => Promise<void>) {
    await expect(
      db.transaction(async (tx) => {
        await body(tx as unknown as AppDatabase)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  }

  const json = (v: Record<string, string>) => sql`${JSON.stringify(v)}::jsonb`

  it('is null with no active set, and the active set’s light and dark tokens otherwise (drafts never count)', async () => {
    await inRolledBack(async (tx) => {
      await tx.execute(sql`update brand_visual_sets set status = 'retired' where status = 'active'`)
      await tx.execute(
        sql`insert into brand_visual_sets (name, status, css_vars) values ('draft', 'draft', ${json({ '--primary': 'red' })})`,
      )
      expect(await findActiveVisualTokens(tx)).toBeNull()

      await tx.execute(sql`insert into brand_visual_sets (name, status, css_vars, dark_css_vars)
        values ('live', 'active', ${json({ '--primary': 'blue' })}, ${json({ '--primary': 'navy' })})`)
      expect(await findActiveVisualTokens(tx)).toEqual({
        cssVars: { '--primary': 'blue' },
        darkCssVars: { '--primary': 'navy' },
      })
    })
  })

  it('reads a set without dark tokens as darkCssVars null', async () => {
    await inRolledBack(async (tx) => {
      await tx.execute(sql`update brand_visual_sets set status = 'retired' where status = 'active'`)
      await tx.execute(
        sql`insert into brand_visual_sets (name, status, css_vars) values ('live', 'active', ${json({ '--primary': 'blue' })})`,
      )
      expect(await findActiveVisualTokens(tx)).toEqual({ cssVars: { '--primary': 'blue' }, darkCssVars: null })
    })
  })
})
