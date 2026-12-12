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

  it('reads the company schema when mod_brand exists but has not adopted the table, without USAGE on mod_brand', async () => {
    // os.cerberusblue.com on the v0.5.82 upgrade: mod_brand existed (owner-only), the table was still
    // public.brand_visual_sets, and to_regclass('mod_brand.…') failed with "permission denied for
    // schema mod_brand" on the app role, so the root layout answered 500 on every page.
    await inRolledBack(async (tx) => {
      const [{ kind }] = (await tx.execute(sql`select c.relkind as kind from pg_class c
        join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'brand_visual_sets'`)) as unknown as { kind: string }[]
      if (kind === 'v') {
        await tx.execute(sql`drop view public.brand_visual_sets`)
        await tx.execute(sql`alter table mod_brand.brand_visual_sets set schema public`)
      }
      await tx.execute(sql`update brand_visual_sets set status = 'retired' where status = 'active'`)
      await tx.execute(
        sql`insert into brand_visual_sets (name, status, css_vars) values ('live', 'active', ${json({ '--primary': 'blue' })})`,
      )
      await tx.execute(sql`create schema if not exists mod_brand`)
      await tx.execute(sql`create role ee_probe_no_mod_brand nologin`)
      await tx.execute(sql`grant usage on schema public to ee_probe_no_mod_brand`)
      await tx.execute(sql`grant select on public.brand_visual_sets to ee_probe_no_mod_brand`)
      await tx.execute(sql`set local role ee_probe_no_mod_brand`)
      expect(await findActiveVisualTokens(tx)).toEqual({ cssVars: { '--primary': 'blue' }, darkCssVars: null })
    })
  })
})
