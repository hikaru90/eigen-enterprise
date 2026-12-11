import { randomUUID } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { adoptLegacyTables } from './module-db-adopt'
import { provisionModuleDb } from './module-db'

/**
 * Adopting a module's legacy company-schema tables against real Postgres (the test DB, :5433):
 * the rows survive the move, the module role owns the table, a second run changes nothing, the
 * compatibility view still reads/writes/upserts like the old table (rollback to an older core),
 * the cascade from "user" still deletes through the moved table, and a table in both schemas is
 * refused. Each case uses its own throwaway module id and table, never recap's real tables.
 * Needs DATABASE_URL (an owner connection).
 */

const url = process.env.DATABASE_URL?.trim()
const PASSWORD = 'ab'.repeat(16)

describe.skipIf(!url)('adoptLegacyTables (Postgres)', () => {
  let sql: postgres.Sql
  const cleanup: (() => Promise<unknown>)[] = []

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  afterAll(async () => {
    for (const c of cleanup.reverse()) await c().catch(() => {})
    await sql.end()
  })

  /** A module id, its schema, and a legacy table in public with a FK to "user" and one row. */
  async function fixture() {
    const id = `adopt${randomUUID().slice(0, 8)}`
    const name = `mod_${id}`
    const table = `${id}_items`
    const userId = `adopt-user-${randomUUID()}`
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${userId}, 'Adopt spec', ${`${userId}@example.com`}, true, now(), now())`
    await sql.unsafe(`CREATE TABLE public."${table}" (id serial PRIMARY KEY, member_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE, note text NOT NULL DEFAULT 'none', UNIQUE (member_id))`)
    await sql.unsafe(`INSERT INTO public."${table}" (member_id, note) VALUES ('${userId}', 'kept')`)
    cleanup.push(
      () => sql.unsafe(`DROP VIEW IF EXISTS public."${table}"`),
      () => sql.unsafe(`DROP TABLE IF EXISTS public."${table}"`),
      () => sql.unsafe(`DROP SCHEMA IF EXISTS "${name}" CASCADE`),
      () => sql`DROP POLICY IF EXISTS ${sql(name)} ON drizzle.__ee_module_migrations`,
      () => sql.unsafe(`DROP OWNED BY "${name}"`),
      () => sql.unsafe(`DROP ROLE IF EXISTS "${name}"`),
      () => sql`delete from "user" where id = ${userId}`,
    )
    await provisionModuleDb(sql, id, PASSWORD)
    return { id, name, table, userId }
  }
  const adopt = (f: { id: string; name: string; table: string }) =>
    sql.begin((tx) => adoptLegacyTables(tx, f.id, f.name, [f.table]))
  const kind = async (schema: string, table: string) =>
    (await sql`SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ${schema} AND c.relname = ${table}`)[0]?.relkind ?? null

  it('moves the table with its rows, gives it to the module role and leaves a view', async () => {
    const f = await fixture()
    expect(await adopt(f)).toEqual([{ table: f.table, outcome: 'adopted' }])
    expect(await kind(f.name, f.table)).toBe('r')
    expect(await kind('public', f.table)).toBe('v')
    const [owner] = await sql`SELECT tableowner FROM pg_tables WHERE schemaname = ${f.name} AND tablename = ${f.table}`
    expect(owner.tableowner).toBe(f.name)
    const rows = await sql.unsafe(`SELECT member_id, note FROM "${f.name}"."${f.table}"`)
    expect(rows).toEqual([{ member_id: f.userId, note: 'kept' }])
  })

  it('is idempotent: a second run changes nothing and keeps the data', async () => {
    const f = await fixture()
    await adopt(f)
    expect(await adopt(f)).toEqual([{ table: f.table, outcome: 'already' }])
    expect(await sql.unsafe(`SELECT note FROM "${f.name}"."${f.table}"`)).toEqual([{ note: 'kept' }])
  })

  it('the view still serves an older core: select, upsert with defaults, delete', async () => {
    const f = await fixture()
    await adopt(f)
    await sql.unsafe(`INSERT INTO public."${f.table}" (member_id, note) VALUES ('${f.userId}', 'again') ON CONFLICT (member_id) DO UPDATE SET note = EXCLUDED.note`)
    expect(await sql.unsafe(`SELECT note FROM public."${f.table}"`)).toEqual([{ note: 'again' }])
    await sql.unsafe(`DELETE FROM public."${f.table}"`)
    await sql.unsafe(`INSERT INTO public."${f.table}" (member_id) VALUES ('${f.userId}')`)
    expect(await sql.unsafe(`SELECT note FROM "${f.name}"."${f.table}"`)).toEqual([{ note: 'none' }])
  })

  it('the cascade from "user" still deletes the member\'s rows in the module schema', async () => {
    const f = await fixture()
    await adopt(f)
    await sql`delete from "user" where id = ${f.userId}`
    expect(await sql.unsafe(`SELECT count(*)::int AS n FROM "${f.name}"."${f.table}"`)).toEqual([{ n: 0 }])
  })

  it('the module role reaches the moved table on its own connection', async () => {
    const f = await fixture()
    await adopt(f)
    const u = new URL(url!)
    u.username = f.name
    u.password = PASSWORD
    const mod = postgres(u.toString(), { prepare: false, max: 1, onnotice: () => {} })
    try {
      expect(await mod.unsafe(`SELECT note FROM "${f.table}"`)).toEqual([{ note: 'kept' }])
    } finally {
      await mod.end()
    }
  })

  it('a table the core still reads stays readable by its old readers, also when adopted before the grant', async () => {
    const f = await fixture()
    const reader = `adopt_reader_${randomUUID().slice(0, 8)}`
    await sql.unsafe(`CREATE ROLE "${reader}" NOLOGIN`)
    cleanup.push(
      () => sql.unsafe(`DROP OWNED BY "${reader}"`),
      () => sql.unsafe(`DROP ROLE IF EXISTS "${reader}"`),
    )
    await sql.unsafe(`GRANT SELECT ON public."${f.table}" TO "${reader}"`)
    const can = async () =>
      (
        await sql`SELECT has_schema_privilege(${reader}, ${f.name}, 'USAGE') AS usage,
                         has_table_privilege(${reader}, ${`"${f.name}"."${f.table}"`}, 'SELECT') AS sel,
                         has_table_privilege(${reader}, ${`"${f.name}"."${f.table}"`}, 'INSERT') AS ins`
      )[0]
    // Adopted by a core without the grant (as v0.5.81's release candidate did): the next provision grants it.
    await sql.begin((tx) => adoptLegacyTables(tx, f.id, f.name, [f.table], []))
    // SET SCHEMA keeps the table's ACL; what the old readers lack is USAGE on the module schema.
    expect(await can()).toEqual({ usage: false, sel: true, ins: false })
    await sql.begin((tx) => adoptLegacyTables(tx, f.id, f.name, [f.table], [f.table]))
    expect(await can()).toEqual({ usage: true, sel: true, ins: false })
  })

  it('refuses a table that exists in both schemas, moving nothing', async () => {
    const f = await fixture()
    await sql.unsafe(`CREATE TABLE "${f.name}"."${f.table}" (id int)`)
    await expect(adopt(f)).rejects.toThrow(/both in the company schema and in/)
    expect(await kind('public', f.table)).toBe('r')
    expect(await sql.unsafe(`SELECT note FROM public."${f.table}"`)).toEqual([{ note: 'kept' }])
  })

  it('refuses when the legacy table is missing everywhere', async () => {
    const f = await fixture()
    await expect(sql.begin((tx) => adoptLegacyTables(tx, f.id, f.name, ['no_such_table']))).rejects.toThrow(/cannot adopt table no_such_table/)
  })
})
