import type { ForeignKey } from './order'
import type postgres from 'postgres'
import { createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { and, desc, eq } from 'drizzle-orm'
import { KernelError } from '$lib/kernel/errors'
import type { CompanyImportView, ImportPort } from '$lib/kernel/import-tools'
import { liveArchiveStore } from '$lib/server/archive/store'
import { getUserRole } from '$lib/server/auth/user-role'
import { companyDb } from '$lib/server/db'
import type { AppDatabase } from '$lib/server/db/context'
import { companyImport, type CompanyImportPerson, type CompanyImportProgress } from '$lib/server/db/kernel.schema'
import type { UserJobQueue } from '$lib/server/db/schema'
import { areaBlobStoreVia, driveBlobStoreVia } from '$lib/server/drive-files/live-storage'
import { diskBlobStore, driveBlobKey, resolveDriveStorageDir } from '$lib/server/drive-files/storage'
import { env } from '$lib/server/env/private-env'
import { readCatalog, SYSTEM_SCHEMAS } from '$lib/server/export/company/catalog'
import { planCompanyExport } from '$lib/server/export/company/plan'
import { COMPANY_EXPORT_EXCLUDED_SCHEMAS, COMPANY_EXPORT_RULES } from '$lib/server/export/company/rules'
import { createAdminSql } from '$lib/server/job-queue/admin-db'
import { COMPANY_IMPORT_JOB, COMPANY_IMPORT_REEMBED_JOB } from '$lib/server/job-queue/constants'
import { enqueueUserJob } from '$lib/server/job-queue/enqueue'
import { companyAiStore } from '$lib/server/llm/company-ai'
import { EMBEDDING_DIMENSIONS } from '$lib/server/llm/embedding'
import { adoptedTableNames } from '$lib/server/module-db-adopt'
import { assignmentsComplete, checkAssignments, exportedPeople, preselect, type Member } from './people'
import { isReembedTable, parseReembedPayload, planReembedJobs, reembedRows, SELF_REEMBEDDING_TABLES, type ReembedPorts, type ReembedRow, type ReembedTable } from './reembed'
import { checkManifest, importCompany, ImportRefusedError, type ImportPorts, type InsertResult, type TargetCatalog } from './run'
import { contentTables, InstallNotEmptyError } from './tables'
import { readZipIndex, readZipJsonLines, readZipText } from './zip-reader'

/**
 * Live wiring of the company import (plan/phase-export.md X4). Like the export (export/company/
 * live.ts), the job queue only triggers the run: the row is claimed once (queued → running) and the
 * import runs detached, so the queue's stale-job recovery can never start it twice. An import a
 * restart cut off is marked failed at boot, loudly — its rows stay, so the install is no longer empty
 * and a new import is refused until the install is set up fresh.
 *
 * Everything runs on the admin pool (no RLS in the way, no superuser rights used: foreign keys stay
 * on, order.ts orders the writes).
 */

export function importDir(): string {
  const explicit = env.EE_IMPORT_DIR?.trim()
  if (explicit) return explicit
  const state = env.EE_STATE_DIR?.trim()
  if (state) return join(state, 'imports')
  throw new Error(
    'company import storage is not configured: set EE_IMPORT_DIR, or run under the ee substrate which injects EE_STATE_DIR (imports then live at $EE_STATE_DIR/imports).',
  )
}

export const importFile = (id: string) => join(importDir(), `${id}.zip`)

type Row = typeof companyImport.$inferSelect

/** `schema.table` (or a public table) as a quoted reference; module tables may carry any name. */
export function quoteTable(name: string): string {
  const dot = name.indexOf('.')
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`
  return dot < 0 ? q(name) : `${q(name.slice(0, dot))}.${q(name.slice(dot + 1))}`
}
const q = (c: string) => `"${c.replace(/"/g, '""')}"`

async function members(sql: postgres.Sql): Promise<Member[]> {
  return sql<Member[]>`SELECT id, name, email, role FROM "user" WHERE kind = 'human' ORDER BY name, email`
}

/** The company-content tables (tables.ts) that already have a row. */
async function contentInUse(sql: postgres.Sql): Promise<string[]> {
  const plan = planCompanyExport(await readCatalog(sql), COMPANY_EXPORT_RULES, COMPANY_EXPORT_EXCLUDED_SCHEMAS, adoptedTableNames())
  const tables = contentTables(plan.filter((p) => p.export === 'rows').map((p) => p.table))
  const used: string[] = []
  for (const t of tables) {
    const [{ used: u }] = await sql.unsafe<{ used: boolean }[]>(`SELECT EXISTS (SELECT 1 FROM ${quoteTable(t)}) AS used`)
    if (u) used.push(t)
  }
  return used
}

function toView(r: Row, all: Member[]): CompanyImportView {
  const suggested = preselect(r.people, all)
  const check = checkAssignments(r.people, all, r.assignments)
  return {
    id: r.id,
    status: r.status,
    requestedBy: r.requestedBy,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    bytes: r.bytes ?? null,
    source: r.source,
    people: r.people.map((p) => ({ ...p, memberId: r.assignments[p.id] ?? null, suggestedMemberId: suggested[p.id] ?? null })),
    members: all,
    ready: assignmentsComplete(check),
    progress: r.progress ?? null,
    report: r.report ?? null,
    error: r.error ?? null,
  }
}

async function withSql<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = createAdminSql(1)
  try {
    return await fn(sql)
  } finally {
    await sql.end()
  }
}

async function row(id: string): Promise<Row | null> {
  const [r] = await companyDb().select().from(companyImport).where(eq(companyImport.id, id)).limit(1)
  return r ?? null
}

async function view(r: Row | null): Promise<CompanyImportView | null> {
  if (!r) return null
  return withSql(async (sql) => toView(r, await members(sql)))
}

function refused(err: unknown): never {
  if (err instanceof InstallNotEmptyError || err instanceof ImportRefusedError) throw new KernelError('invalid_input', err.message)
  throw err
}

/** Boot: an import the restart cut off is failed, said plainly. */
export async function failInterruptedImports(): Promise<number> {
  const cut = await companyDb()
    .update(companyImport)
    .set({
      status: 'failed',
      error: 'The server restarted while this import was running. Its rows so far stay; set up a fresh install to import again.',
      finishedAt: new Date(),
    })
    .where(eq(companyImport.status, 'running'))
    .returning({ id: companyImport.id })
  return cut.length
}

export const liveImportPort: ImportPort = {
  isAdmin: async (userId) => {
    const role = await getUserRole(userId)
    return role === 'owner' || role === 'admin'
  },
  start: async (userId, archive) => {
    await mkdir(importDir(), { recursive: true })
    const [r] = await companyDb()
      .insert(companyImport)
      .values({ requestedBy: userId, source: { format: 0, company: null, exportedAt: '', appVersion: '', embeddingModel: null } })
      .returning()
    const file = importFile(r.id)
    try {
      await pipeline(Readable.from(archive), createWriteStream(file, { flags: 'wx' }))
      const index = await readZipIndex(file)
      const manifestEntry = index.get('manifest.json')
      if (!manifestEntry) throw new ImportRefusedError('This file is not a company export (it has no manifest.json).')
      const manifest = checkManifest(JSON.parse(await readZipText(file, manifestEntry)))
      const userEntry = index.get('data/user.jsonl')
      if (!userEntry) throw new ImportRefusedError('This export has no data/user.jsonl, so nobody could be assigned.')
      const users: Record<string, unknown>[] = []
      for await (const u of readZipJsonLines(file, userEntry)) users.push(u)
      const people: CompanyImportPerson[] = exportedPeople(users)
      const inUse = await withSql(contentInUse)
      if (inUse.length) throw new InstallNotEmptyError(inUse)
      const [u] = await companyDb()
        .update(companyImport)
        .set({
          bytes: (await stat(file)).size,
          people,
          source: {
            format: manifest.format,
            company: manifest.company,
            exportedAt: manifest.exportedAt,
            appVersion: manifest.appVersion,
            embeddingModel: manifest.vectors.model,
          },
        })
        .where(eq(companyImport.id, r.id))
        .returning()
      return (await view(u))!
    } catch (err) {
      // A refused archive leaves nothing behind: no file, no row.
      await rm(file, { force: true })
      await companyDb().delete(companyImport).where(eq(companyImport.id, r.id))
      if (err instanceof SyntaxError) throw new KernelError('invalid_input', `manifest.json is not JSON: ${err.message}`)
      if (err instanceof Error && err.name === 'ZipReadError') throw new KernelError('invalid_input', err.message)
      return refused(err)
    }
  },
  assign: async (id, assignments) => {
    const r = await row(id)
    if (!r) return null
    if (r.status !== 'uploaded') throw new KernelError('run_in_progress', `This import is ${r.status}; its people can no longer change.`)
    const next = { ...r.assignments }
    for (const [person, member] of Object.entries(assignments)) {
      if (member === null) delete next[person]
      else next[person] = member
    }
    const all = await withSql(members)
    const check = checkAssignments(r.people, all, next)
    if (check.unknownPeople.length) throw new KernelError('invalid_input', `Not an exported person of this import: ${check.unknownPeople.join(', ')}.`)
    if (check.unknownMembers.length) throw new KernelError('invalid_input', `Not a member of this workspace: ${check.unknownMembers.join(', ')}.`)
    const [u] = await companyDb().update(companyImport).set({ assignments: next }).where(eq(companyImport.id, id)).returning()
    return toView(u, all)
  },
  run: async (id, userId) => {
    const r = await row(id)
    if (!r) return null
    if (r.status !== 'uploaded') throw new KernelError('run_in_progress', `This import is already ${r.status}.`)
    const all = await withSql(members)
    const check = checkAssignments(r.people, all, r.assignments)
    if (!assignmentsComplete(check)) {
      const names = check.unassigned.map((p) => `${p.name} <${p.email}>`)
      throw new KernelError(
        'invalid_input',
        names.length
          ? `Assign every exported person to a member first. Not assigned yet: ${names.join(', ')}.`
          : `The assignments name people or members that are gone: ${[...check.unknownPeople, ...check.unknownMembers].join(', ')}.`,
      )
    }
    const inUse = await withSql(contentInUse)
    if (inUse.length) throw new KernelError('invalid_input', new InstallNotEmptyError(inUse).message)
    const [u] = await companyDb().update(companyImport).set({ status: 'queued' }).where(eq(companyImport.id, id)).returning()
    const queued = await enqueueUserJob({
      userId,
      jobType: COMPANY_IMPORT_JOB,
      runAfter: new Date(),
      dedupeKey: `company_import:${id}`,
      payload: { importId: id },
      maxAttempts: 1,
    })
    if (!queued.enqueued) throw new Error(`company import ${id}: the job was not queued (${queued.reason})`)
    return toView(u, all)
  },
  get: async (id) => view(await row(id)),
  latest: async () => {
    const [r] = await companyDb().select().from(companyImport).orderBy(desc(companyImport.createdAt)).limit(1)
    return view(r ?? null)
  },
}

/** The job: claims the import once and starts it detached (see the file comment). */
export async function processCompanyImportJob(job: UserJobQueue): Promise<void> {
  const id = typeof job.payload.importId === 'string' ? job.payload.importId : ''
  if (!id) throw new Error(`company import job ${job.id} has no importId`)
  const claimed = await companyDb()
    .update(companyImport)
    .set({ status: 'running', startedAt: new Date() })
    .where(and(eq(companyImport.id, id), eq(companyImport.status, 'queued')))
    .returning({ assignments: companyImport.assignments })
  if (!claimed.length) return // already running, done or failed: nothing to do
  void runCompanyImport(id, claimed[0].assignments)
}

// --- the ports on the admin pool -----------------------------------------------------------------

async function readTarget(sql: postgres.Sql): Promise<TargetCatalog> {
  const key = (schema: string, table: string) => (schema === 'public' ? table : `${schema}.${table}`)
  const system = SYSTEM_SCHEMAS as unknown as string[]
  const cols = await sql<{ nspname: string; relname: string; attname: string; generated: boolean; nullable: boolean; has_default: boolean }[]>`
    SELECT n.nspname, c.relname, a.attname, a.attgenerated <> '' AS generated, NOT a.attnotnull AS nullable,
      (a.atthasdef OR a.attidentity <> '') AS has_default
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE a.attnum > 0 AND NOT a.attisdropped AND n.nspname NOT IN ${sql(system)} AND n.nspname NOT LIKE 'pg_temp%'
    ORDER BY n.nspname, c.relname, a.attnum`
  const tables: TargetCatalog['tables'] = {}
  for (const c of cols) {
    const t = (tables[key(c.nspname, c.relname)] ??= { columns: [], primaryKey: [] })
    t.columns.push({ name: c.attname, generated: c.generated, nullable: c.nullable, hasDefault: c.has_default })
  }
  const cons = await sql<{ conname: string; contype: string; nspname: string; relname: string; cols: string[]; ref_nspname: string | null; ref_relname: string | null; ref_cols: string[] | null }[]>`
    SELECT con.conname, con.contype, n.nspname, c.relname,
      ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.i)::text[] AS cols,
      rn.nspname AS ref_nspname, rc.relname AS ref_relname,
      CASE WHEN con.contype = 'f' THEN ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.i)::text[] END AS ref_cols
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_class rc ON rc.oid = con.confrelid
    LEFT JOIN pg_namespace rn ON rn.oid = rc.relnamespace
    WHERE con.contype IN ('p', 'f') AND n.nspname NOT IN ${sql(system)}`
  const fks: ForeignKey[] = []
  for (const c of cons) {
    const table = key(c.nspname, c.relname)
    if (!tables[table]) continue
    if (c.contype === 'p') {
      tables[table].primaryKey = c.cols
      continue
    }
    const nullable = c.cols.every((name) => tables[table].columns.find((x) => x.name === name)?.nullable)
    fks.push({ name: c.conname, table, columns: c.cols, refTable: key(c.ref_nspname!, c.ref_relname!), refColumns: c.ref_cols!, nullable })
  }
  return { tables, fks }
}

/** Unique keys (constraints and plain unique indexes) per table, for finding the row a duplicate met. */
async function readUniqueKeys(sql: postgres.Sql): Promise<Map<string, string[][]>> {
  const rows = await sql<{ nspname: string; relname: string; cols: string[] }[]>`
    SELECT n.nspname, c.relname,
      ARRAY(SELECT a.attname FROM unnest(i.indkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n ORDER BY k.o)::text[] AS cols
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE i.indisunique AND i.indpred IS NULL AND i.indexprs IS NULL AND n.nspname NOT IN ${sql(SYSTEM_SCHEMAS as unknown as string[])}`
  const out = new Map<string, string[][]>()
  for (const r of rows) {
    const t = r.nspname === 'public' ? r.relname : `${r.nspname}.${r.relname}`
    out.set(t, [...(out.get(t) ?? []), r.cols])
  }
  return out
}

/** A foreign key resolves for the source row `r` (MATCH SIMPLE: a NULL column means "no reference"). */
const fkHolds = (f: ForeignKey) =>
  `(${f.columns.map((c) => `r.${q(c)} IS NULL`).join(' OR ')} OR EXISTS (SELECT 1 FROM ${quoteTable(f.refTable)} p WHERE ${f.columns
    .map((c, i) => `p.${q(f.refColumns[i])} = r.${q(c)}`)
    .join(' AND ')}))`

type ReembedQueue = Map<string, Record<string, unknown>[]>

async function liveImportPorts(sql: postgres.Sql, id: string, target: TargetCatalog, reembedQueue: ReembedQueue): Promise<ImportPorts> {
  const { drizzle } = await import('drizzle-orm/postgres-js')
  const schema = await import('$lib/server/db/schema')
  const { encryptCompanyValueVia } = await import('$lib/server/crypto/tenant-encryption')
  const db = drizzle(sql, { schema }) as unknown as AppDatabase
  const uniques = await readUniqueKeys(sql)
  const root = resolveDriveStorageDir(env)
  const key = driveBlobKey(env)
  const stores: Record<string, { put(bytes: Uint8Array): Promise<{ sha256: string }> }> = {
    drive: driveBlobStoreVia(sql, env),
    'mail-assets': areaBlobStoreVia(sql, 'mail-assets', env),
    'brand-social': diskBlobStore(join(root, 'brand-social'), key),
    profile: diskBlobStore(join(root, 'profile'), key),
    company: diskBlobStore(join(root, 'company'), key),
    archive: { put: (bytes) => liveArchiveStore(env).put(bytes) },
  }
  // Brain items whose content lost its vectors: their graph pass runs again once everything is in.
  const recompile = new Set<string>()

  return {
    target: async () => target,
    embedding: async () => ({ model: (await companyAiStore().read()).embeddingModel, dimensions: EMBEDDING_DIMENSIONS }),
    contentInUse: () => contentInUse(sql),
    insert: async (table, rows, opts): Promise<InsertResult> => {
      const spec = target.tables[table]
      const ref = quoteTable(table)
      const writable = new Set(spec.columns.filter((c) => !c.generated).map((c) => c.name))
      const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => writable.has(c))
      const fks = target.fks.filter((f) => f.table === table && !opts.skipFks.some((s) => s.name === f.name))
      const src = `SELECT (e.ord - 1)::int AS ord, r.* FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY e(v, ord), LATERAL jsonb_populate_record(NULL::${ref}, e.v) r`
      const orphans: InsertResult['orphans'] = []
      if (fks.length) {
        const missing = `CASE ${fks.map((f, i) => `WHEN NOT ${fkHolds(f)} THEN ${i}`).join(' ')} END`
        const bad = await sql.unsafe<{ ord: number; fk: number }[]>(`SELECT ord, ${missing} AS fk FROM (${src}) r WHERE ${missing} IS NOT NULL`, [JSON.stringify(rows)])
        for (const b of bad) orphans.push({ index: b.ord, refTable: fks[b.fk].refTable })
      }
      const skip = new Set(orphans.map((o) => o.index))
      const ok = rows.map((r, index) => ({ r, index })).filter((x) => !skip.has(x.index))
      if (!ok.length) return { inserted: 0, orphans, duplicates: [] }
      const pk = spec.primaryKey
      const list = cols.map(q).join(', ')
      const returned = await sql.unsafe<Record<string, unknown>[]>(
        `INSERT INTO ${ref} (${list}) OVERRIDING SYSTEM VALUE SELECT ${list} FROM jsonb_populate_recordset(NULL::${ref}, $1::jsonb) ` +
          `ON CONFLICT DO NOTHING RETURNING ${pk.length ? pk.map((c) => `${q(c)}::text AS ${q(c)}`).join(', ') : '1 AS one'}`,
        [JSON.stringify(ok.map((x) => x.r))],
      )
      const duplicates: InsertResult['duplicates'] = []
      if (returned.length < ok.length) {
        const keyOf = (v: Record<string, unknown>) => pk.map((c) => String(v[c])).join('\u0000')
        const written = new Set(returned.map(keyOf))
        const dupes = pk.length ? ok.filter((x) => !written.has(keyOf(x.r))) : ok.slice(returned.length)
        for (const d of dupes) duplicates.push({ index: d.index, existingId: pk.length === 1 ? await existingIdFor(table, pk[0], d.r) : null })
      }
      return { inserted: returned.length, orphans, duplicates }
    },
    relink: async (table, fk, primaryKey, rows) => {
      const ref = quoteTable(table)
      const set = fk.columns.map(q).join(', ')
      const updated = await sql.unsafe<{ one: number }[]>(
        `UPDATE ${ref} t SET (${set}) = ROW(${fk.columns.map((c) => `r.${q(c)}`).join(', ')}) ` +
          `FROM jsonb_populate_recordset(NULL::${ref}, $1::jsonb) r ` +
          `WHERE ${primaryKey.map((c) => `t.${q(c)} = r.${q(c)}`).join(' AND ')} AND ${fkHolds(fk)} RETURNING 1 AS one`,
        [JSON.stringify(rows)],
      )
      return { linked: updated.length, unlinked: rows.length - updated.length }
    },
    seal: (at) => encryptCompanyValueVia(db, at),
    putBlob: async (store, chunks) => {
      const s = stores[store]
      if (!s) throw new ImportRefusedError(`No blob store ${store} on this install.`)
      const parts: Uint8Array[] = []
      for await (const c of chunks) parts.push(c)
      return (await s.put(Buffer.concat(parts))).sha256
    },
    queueReembed: async (table, rows) => {
      if (table === 'brain_content') {
        for (const r of rows) if (typeof r.item_id === 'string') recompile.add(r.item_id)
        return
      }
      if (SELF_REEMBEDDING_TABLES.has(table)) return // the wiki and message search embed what has no vector on their own
      if (!isReembedTable(table)) throw new ImportRefusedError(`${table}: its vectors were made by another model and this install has no path that embeds them again.`)
      // Only rows the import actually wrote (an orphan was skipped) and that still lack their vector.
      const ids = rows.map((r) => r.id).filter((x): x is string => typeof x === 'string')
      const owner = table === 'brain_entity' ? 'NULL::text' : 'user_id'
      const found = await sql.unsafe<{ id: string; user_id: string | null }[]>(
        `SELECT id::text AS id, ${owner} AS user_id FROM ${quoteTable(table)} WHERE id::text = ANY($1::text[]) AND embedding IS NULL`,
        [ids],
      )
      ;(reembedQueue.get(table) ?? reembedQueue.set(table, []).get(table)!).push(...found)
    },
    reembedding: async () => Object.fromEntries([...reembedQueue].map(([t, rows]) => [t, rows.length])),
    rebuildGraph: async () => (await import('$lib/server/brain/graph/rebuild')).rebuildCompanyBrainGraph(db),
    progress: async (p: CompanyImportProgress) => {
      await companyDb().update(companyImport).set({ progress: p }).where(eq(companyImport.id, id))
    },
    finish: async () => {
      if (recompile.size) {
        await sql`UPDATE brain_item_consumer_state SET status = 'pending', processed_version = NULL, attempts = 0, error = NULL
          WHERE consumer = 'graph' AND item_id = ANY(${[...recompile]}::uuid[])`
      }
      // Sequences behind serial and identity columns move past the imported ids.
      const seqs = await sql<{ seq: string; tbl: string; col: string }[]>`
        SELECT s.oid::regclass::text AS seq, c.oid::regclass::text AS tbl, a.attname AS col
        FROM pg_class s
        JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
        JOIN pg_class c ON c.oid = d.refobjid
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE s.relkind = 'S' AND n.nspname NOT IN ${sql(SYSTEM_SCHEMAS as unknown as string[])}`
      for (const s of seqs) {
        await sql.unsafe(`SELECT setval($1::regclass, m) FROM (SELECT max(${q(s.col)})::bigint AS m FROM ${s.tbl}) x WHERE m IS NOT NULL`, [s.seq])
      }
    },
  }

  /** The id of the row an exported row met on a unique key (the existing row stands for it from now on). */
  async function existingIdFor(table: string, pkCol: string, r: Record<string, unknown>): Promise<string | null> {
    const ref = quoteTable(table)
    for (const cols of uniques.get(table) ?? []) {
      if (cols.some((c) => r[c] == null)) continue
      const [hit] = await sql.unsafe<{ id: string }[]>(
        `SELECT t.${q(pkCol)}::text AS id FROM ${ref} t, jsonb_populate_record(NULL::${ref}, $1::jsonb) r WHERE ${cols.map((c) => `t.${q(c)} = r.${q(c)}`).join(' AND ')} LIMIT 1`,
        [JSON.stringify(r)],
      )
      if (hit) return hit.id
    }
    return null
  }
}

export async function runCompanyImport(id: string, assignments: Record<string, string>): Promise<void> {
  const sql = createAdminSql(2)
  try {
    const file = importFile(id)
    const index = await readZipIndex(file)
    const manifestEntry = index.get('manifest.json')
    if (!manifestEntry) throw new ImportRefusedError('The stored archive has no manifest.json.')
    const manifest = checkManifest(JSON.parse(await readZipText(file, manifestEntry)))
    const target = await readTarget(sql)
    const reembedQueue: ReembedQueue = new Map()
    const report = await importCompany({ file, index, manifest, people: assignments }, await liveImportPorts(sql, id, target, reembedQueue))
    await companyDb().update(companyImport).set({ status: 'done', report, finishedAt: new Date() }).where(eq(companyImport.id, id))
    // The report holds what the archive told; its copy on disk is the company's data in plaintext, so it goes.
    await rm(file, { force: true })
    // Queued only now: each job counts itself into the stored report's `reembedding`.
    await queueReembedJobs(id, reembedQueue)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[company-import] failed', { id, message })
    await companyDb().update(companyImport).set({ status: 'failed', error: message, finishedAt: new Date() }).where(eq(companyImport.id, id))
  } finally {
    await sql.end()
  }
}

// --- re-embedding after a model mismatch (reembed.ts) --------------------------------------------

async function queueReembedJobs(importId: string, queue: ReembedQueue): Promise<void> {
  if (![...queue.values()].some((rows) => rows.length)) return
  const { companyOwnerId } = await import('$lib/server/llm/company-provider')
  const owner = queue.get('brain_entity')?.length ? await companyOwnerId() : null
  for (const job of planReembedJobs(importId, queue, owner)) {
    const queued = await enqueueUserJob({
      userId: job.payer,
      jobType: COMPANY_IMPORT_REEMBED_JOB,
      runAfter: new Date(),
      payload: { importId: job.importId, table: job.table, ids: job.ids },
    })
    if (!queued.enqueued) throw new Error(`company import ${importId}: a re-embed job for ${job.table} was not queued (${queued.reason})`)
  }
}

const vectorLiteral = (v: number[]) => `[${v.join(',')}]`

/** The rows of one job that still have no vector, with the text the normal write embeds (reembed.ts). */
async function loadReembedRows(sql: postgres.Sql, db: AppDatabase, table: ReembedTable, ids: readonly string[]): Promise<ReembedRow[]> {
  const { decryptCompanyValueVia } = await import('$lib/server/crypto/tenant-encryption')
  // An imported thought's text is sealed with this install's company key again (reseal.ts).
  const thoughtText = async (r: { user_id: string; normalized_text: string; normalized_text_encrypted: string | null }) =>
    r.normalized_text_encrypted
      ? decryptCompanyValueVia(db, { userId: r.user_id, table: 'thought', column: 'normalized_text', ciphertext: r.normalized_text_encrypted })
      : r.normalized_text
  if (table === 'thought') {
    const rows = await sql<{ id: string; user_id: string; normalized_text: string; normalized_text_encrypted: string | null }[]>`
      SELECT id::text AS id, user_id, normalized_text, normalized_text_encrypted FROM thought WHERE id::text = ANY(${ids as string[]}::text[]) AND embedding IS NULL`
    return Promise.all(rows.map(async (r) => ({ id: r.id, text: await thoughtText(r), copy: null })))
  }
  if (table === 'temporal_event') {
    const rows = await sql<{ id: string; user_id: string; normalized_text: string; normalized_text_encrypted: string | null; thought_embedding: string | null }[]>`
      SELECT te.id::text AS id, th.user_id, th.normalized_text, th.normalized_text_encrypted, th.embedding::text AS thought_embedding
      FROM temporal_event te JOIN thought th ON th.id = te.thought_id
      WHERE te.id::text = ANY(${ids as string[]}::text[]) AND te.embedding IS NULL`
    return Promise.all(
      rows.map(async (r) =>
        r.thought_embedding ? { id: r.id, text: null, copy: JSON.parse(r.thought_embedding) as number[] } : { id: r.id, text: await thoughtText(r), copy: null },
      ),
    )
  }
  const rows = await sql.unsafe<{ id: string; label: string }[]>(
    `SELECT id::text AS id, label FROM ${quoteTable(table)} WHERE id::text = ANY($1::text[]) AND embedding IS NULL`,
    [ids as string[]],
  )
  return rows.map((r) => ({ id: r.id, text: r.label, copy: null }))
}

/**
 * The job: embeds one batch again (one gateway call, billed to the job's user, the row's payer; brain
 * entities on the company provider, as liveEnsureEntity does) and counts the rows into the import's
 * report. Runs under withDbUser(payer) (job-queue/drain.ts); reads and writes on the admin pool.
 */
export async function processCompanyImportReembedJob(job: UserJobQueue): Promise<void> {
  const { importId, table, ids } = parseReembedPayload(job.payload)
  const sql = createAdminSql(1)
  try {
    const { drizzle } = await import('drizzle-orm/postgres-js')
    const schema = await import('$lib/server/db/schema')
    const db = drizzle(sql, { schema }) as unknown as AppDatabase
    const { createThoughtEmbeddings } = await import('$lib/server/llm/embedding')
    const { onCompanyProvider } = await import('$lib/server/llm/company-provider')
    const ports: ReembedPorts = {
      load: (t, list) => loadReembedRows(sql, db, t, list),
      embed: (texts, task) => (table === 'brain_entity' ? onCompanyProvider(() => createThoughtEmbeddings(job.userId, texts, task)) : createThoughtEmbeddings(job.userId, texts, task)),
      write: async (t, rows) => {
        if (!rows.length) return 0
        const updated = await sql.unsafe<{ one: number }[]>(
          `UPDATE ${quoteTable(t)} x SET embedding = v.e::vector FROM jsonb_to_recordset($1::jsonb) v(id text, e text) WHERE x.id::text = v.id AND x.embedding IS NULL RETURNING 1 AS one`,
          [JSON.stringify(rows.map((r) => ({ id: r.id, e: vectorLiteral(r.embedding) })))],
        )
        return updated.length
      },
    }
    const done = await reembedRows({ table, ids }, ports)
    if (done) {
      await sql`UPDATE company_import SET report = jsonb_set(report, ARRAY['reembedding', ${table}::text, 'done'],
        to_jsonb(COALESCE((report #>> ARRAY['reembedding', ${table}::text, 'done'])::int, 0) + ${done}::int))
        WHERE id = ${importId}::uuid AND report #> ARRAY['reembedding', ${table}::text] IS NOT NULL`
    }
  } finally {
    await sql.end()
  }
}
