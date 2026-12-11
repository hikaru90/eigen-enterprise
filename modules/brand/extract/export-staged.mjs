/**
 * Export staged brand corpus items to corpus JSON files (phase-2d M2, dev-time).
 *
 * Usage: node modules/brand/extract/export-staged.mjs
 * Requires DATABASE_URL (owner-run). Reads every brand_corpus_staging row with
 * status 'staged', writes modules/brand/corpus/<id>.json, marks it exported.
 * Loud errors only — no defaults, no partial success without a stack trace.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'

const here = path.dirname(fileURLToPath(import.meta.url))
const corpusDir = path.join(here, '../corpus')

/** DATABASE_URL without drizzle-kit-only query flags (as the core's scripts/db-urls.mjs; a module imports no core script). */
function databaseUrl() {
  const raw = process.env.DATABASE_URL
  if (!raw) throw new Error('DATABASE_URL is required')
  try {
    const u = new URL(raw)
    u.searchParams.delete('uselibpqcompat')
    return u.toString()
  } catch {
    return raw
  }
}

const sql = postgres(databaseUrl(), { max: 1 })

// Brand's tables live in mod_brand once the module host adopted them (src/lib/server/module-db-adopt.ts);
// before that (a box where the module never loaded) still in the company schema.
const [{ adopted }] = await sql`select to_regclass('mod_brand.brand_corpus_staging') is not null as adopted`
const staging = adopted ? sql('mod_brand.brand_corpus_staging') : sql('brand_corpus_staging')

const staged = await sql`
  select id, session_id, name, corpus_item, status, created_at
  from ${staging}
  where status = 'staged'
  order by created_at asc
`

if (staged.length === 0) {
  console.info('no staged corpus items to export')
  await sql.end()
  process.exit(0)
}

mkdirSync(corpusDir, { recursive: true })

for (const row of staged) {
  const item = {
    id: row.id,
    name: row.name,
    ...row.corpus_item,
  }
  const file = path.join(corpusDir, `${row.id}.json`)
  writeFileSync(file, `${JSON.stringify(item, null, 2)}\n`)
  const exported = await sql`
    update ${staging}
    set status = 'exported'
    where id = ${row.id} and status = 'staged'
    returning id
  `
  if (exported.length !== 1) {
    throw new Error(`failed to mark corpus item exported: ${row.id}`)
  }
  console.info(`exported ${row.name} -> modules/brand/corpus/${row.id}.json`)
}

await sql.end()
