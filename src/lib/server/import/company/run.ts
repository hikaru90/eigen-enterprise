import type { CompanyImportProgress, CompanyImportReport } from '$lib/server/db/kernel.schema'
import type { CompanyExportManifest } from '$lib/server/export/company/run'
import { applyVectorImport, planVectorImport, type EmbeddingIdentity, type VectorManifest } from '$lib/server/export/company/vectors'
import { loadOrder, type ForeignKey } from './order'
import { IdRewriter } from './remap'
import { resealRow, type Seal } from './reseal'
import { InstallNotEmptyError, SETUP_TABLES, VERBATIM_TABLES } from './tables'
import { readZipEntry, readZipJsonLines, type ZipEntry } from './zip-reader'

/**
 * Brings a company export into a fresh install (plan/phase-export.md X4, wish 29a13de3). In order:
 *
 * 1. Refuses unless the archive is export format 3, every exported table exists here, and this
 *    install holds no company content yet (tables.ts says why and which tables count).
 * 2. Writes every exported table in foreign-key order (order.ts), batch by batch, each row:
 *    people's ids rewritten to their members (remap.ts), opened sealed texts sealed again with this
 *    install's key (reseal.ts), generated columns left to the database, cycle keys written NULL
 *    and set at the end. Vectors go through applyVectorImport: reused when this install embeds with
 *    the model that made them, else dropped and handed to the embedding path.
 * 3. Puts the files back into this install's sealed blob stores under the same sha256 names.
 * 4. Rebuilds the company graph's AGE projection from the imported tables (brain/graph/rebuild.ts):
 *    the export leaves it out, its graph ids belong to the old database.
 * 5. Reports the rows queued for re-embedding (vectors another model made): the live wiring queues
 *    their jobs once the import is done (reembed.ts).
 *
 * Not written: this install's own setup tables (tables.ts), exported people's user/account/session/
 * principal rows (people become members; AI co-workers' rows are content and are written), rows whose
 * required secret was never exported ("reconnect"), and rows pointing at a row the export does not
 * hold (private, or skipped above). Every one of them is counted in the report, never dropped quietly.
 */

export const COMPANY_IMPORT_FORMAT = 3
const BATCH = 500

export type TargetColumn = { name: string; generated: boolean; nullable: boolean; hasDefault: boolean }
export type TargetTable = { columns: TargetColumn[]; primaryKey: string[] }
export type TargetCatalog = { tables: Record<string, TargetTable>; fks: ForeignKey[] }

export type InsertResult = {
  inserted: number
  /** Rows not written because a row they point at is not here (index into the batch, the key's referenced table). */
  orphans: { index: number; refTable: string }[]
  /** Rows that met an existing row on a unique key; `existingId` = that row's id (single-column primary key) when found. */
  duplicates: { index: number; existingId: string | null }[]
}

export type ImportPorts = {
  target(): Promise<TargetCatalog>
  embedding(): Promise<EmbeddingIdentity>
  /** The company-content tables (tables.ts) that already have a row. */
  contentInUse(): Promise<string[]>
  /** Writes rows (only the target's non-generated columns they carry) where every key not in `skipFks` resolves. */
  insert(table: string, rows: readonly Record<string, unknown>[], opts: { skipFks: readonly ForeignKey[] }): Promise<InsertResult>
  /** Sets a deferred key on rows written NULL; a row whose parent is not here keeps NULL (`unlinked`). */
  relink(table: string, fk: ForeignKey, primaryKey: readonly string[], rows: readonly Record<string, unknown>[]): Promise<{ linked: number; unlinked: number }>
  seal: Seal
  /** Writes a blob into a store (BLOB_STORES); returns its sha256. */
  putBlob(store: string, chunks: AsyncIterable<Uint8Array>): Promise<string>
  /** Rows whose vectors were dropped (model mismatch): embedded again after the import (reembed.ts), or by their own compiler. */
  queueReembed(table: string, rows: readonly Record<string, unknown>[]): Promise<void>
  /** How many rows per table were queued for re-embedding (only rows actually written, still without a vector). */
  reembedding(): Promise<Record<string, number>>
  progress(p: CompanyImportProgress): Promise<void>
  /** Moves every sequence past the imported ids. */
  finish(): Promise<void>
  /** Rebuilds the company graph's projection from the imported rows; the last step. */
  rebuildGraph(): Promise<{ contents: number; entities: number }>
}

export type CompanyImportInput = {
  file: string
  index: Map<string, ZipEntry>
  manifest: CompanyExportManifest
  /** Exported person id → member id here (complete: people.ts checked it). */
  people: Record<string, string>
}

export class ImportRefusedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImportRefusedError'
  }
}

/** The manifest's own checks (format, shape). Pure. */
export function checkManifest(raw: unknown): CompanyExportManifest {
  const m = raw as Partial<CompanyExportManifest> | null
  if (!m || typeof m !== 'object' || typeof m.format !== 'number') throw new ImportRefusedError('This file is not a company export (manifest.json has no format).')
  if (m.format !== COMPANY_IMPORT_FORMAT) {
    throw new ImportRefusedError(
      `This export has format ${m.format}; this install imports format ${COMPANY_IMPORT_FORMAT}. Export the company again on an up-to-date install.`,
    )
  }
  if (!Array.isArray(m.tables) || !m.vectors || !Array.isArray(m.entries)) throw new ImportRefusedError('manifest.json is incomplete (tables, vectors or entries missing).')
  return m as CompanyExportManifest
}

/** Rows a dropped secret makes unusable (its column can't be empty here) vs. rows written without it. Pure. */
export function secretPlan(manifest: CompanyExportManifest, target: TargetCatalog): { skip: Map<string, string[]>; without: Map<string, string[]> } {
  const skip = new Map<string, string[]>()
  const without = new Map<string, string[]>()
  for (const t of manifest.tables) {
    const cols = target.tables[t.table]?.columns ?? []
    for (const c of t.secretColumns) {
      const col = cols.find((x) => x.name === c)
      const required = col ? !col.nullable && !col.hasDefault : false
      const m = required ? skip : without
      m.set(t.table, [...(m.get(t.table) ?? []), c])
    }
  }
  return { skip, without }
}

function vectorSlice(manifest: VectorManifest, table: string): VectorManifest | null {
  const t = manifest.tables.find((x) => x.table === table)
  return t ? { ...manifest, tables: [t] } : null
}

export async function importCompany(input: CompanyImportInput, ports: ImportPorts): Promise<CompanyImportReport> {
  const { manifest, file, index } = input
  checkManifest(manifest)
  const target = await ports.target()
  const missing = manifest.tables.map((t) => t.table).filter((t) => !target.tables[t])
  if (missing.length) {
    throw new ImportRefusedError(`This install has no table ${missing.join(', ')}: the export comes from another version. Update this install to ${manifest.appVersion} or newer first.`)
  }
  const inUse = await ports.contentInUse()
  if (inUse.length) throw new InstallNotEmptyError(inUse)

  const report: CompanyImportReport = {
    tables: [],
    vectors: { reused: 0, reembed: 0, tables: [] },
    reembedding: {},
    graph: { contents: 0, entities: 0 },
    files: 0,
    keptOwn: [],
    reconnect: [],
    skipped: [],
  }
  const rows = new Map(manifest.tables.map((t) => [t.table, t.rows]))
  // People's user rows and principals stay this install's; AI co-workers' are content (written with their ids).
  const coworkers = new Set<string>()
  const userEntry = index.get('data/user.jsonl')
  if (userEntry) for await (const u of readZipJsonLines(file, userEntry)) if (u.kind === 'coworker' && typeof u.id === 'string') coworkers.add(u.id)
  const special = new Set(['user', 'kernel_principals'])
  for (const t of manifest.tables) {
    if (SETUP_TABLES.has(t.table) && !special.has(t.table)) report.keptOwn.push({ table: t.table, rows: t.rows })
  }

  const secrets = secretPlan(manifest, target)
  for (const [table, cols] of secrets.skip) {
    report.reconnect.push({ table, rows: rows.get(table) ?? 0, reason: `needs ${cols.join(', ')}, which an export never carries: connect it again` })
  }
  for (const [table, cols] of secrets.without) {
    if (SETUP_TABLES.has(table)) continue
    report.reconnect.push({ table, rows: rows.get(table) ?? 0, reason: `imported without ${cols.join(', ')}: connect it again` })
  }

  const tables = manifest.tables.map((t) => t.table).filter((t) => (!SETUP_TABLES.has(t) || special.has(t)) && !secrets.skip.has(t))
  const { order, deferred } = loadOrder(tables, target.fks)
  const rewriter = new IdRewriter(input.people)
  const embedding = await ports.embedding()
  report.vectors.tables = planVectorImport(manifest.vectors, embedding)
    .filter((d) => tables.includes(d.table))
    .map((d) => ({ table: d.table, action: d.action, reason: d.reason }))
  const reconnectTables = new Set(secrets.skip.keys())
  const relinkRows = new Map<string, Record<string, unknown>[]>()
  let done = 0
  let total = 0

  for (const table of order) {
    const entry = index.get(`data/${table}.jsonl`)
    if (!entry) throw new ImportRefusedError(`The archive lists ${table} but has no data/${table}.jsonl.`)
    const spec = target.tables[table]
    const known = new Set(spec.columns.map((c) => c.name))
    const generated = spec.columns.filter((c) => c.generated).map((c) => c.name)
    const cycleKeys = deferred.filter((f) => f.table === table)
    if (cycleKeys.length && !spec.primaryKey.length) throw new ImportRefusedError(`${table} points at itself in a cycle but has no primary key to set it by.`)
    const tr = { table, rows: 0, skipped: 0, duplicates: 0, unlinked: 0 }
    const skippedWhy = new Map<string, number>()
    const skip = (why: string, n = 1) => {
      tr.skipped += n
      skippedWhy.set(why, (skippedWhy.get(why) ?? 0) + n)
    }
    let keptOwn = 0

    const write = async (batch: Record<string, unknown>[]) => {
      const res = await ports.insert(table, batch, { skipFks: cycleKeys })
      tr.rows += res.inserted
      for (const o of res.orphans) {
        if (reconnectTables.has(o.refTable)) {
          reconnectTables.add(table)
          const r = report.reconnect.find((x) => x.table === table && x.reason.startsWith('depends on'))
          if (r) r.rows += 1
          else report.reconnect.push({ table, rows: 1, reason: `depends on ${o.refTable}, which has to be connected again` })
          tr.skipped += 1
        } else skip(`points at a ${o.refTable} row that is not in the export (private, or left out)`)
      }
      for (const d of res.duplicates) {
        tr.duplicates += 1
        const pk = spec.primaryKey
        const oldId = pk.length === 1 ? batch[d.index][pk[0]] : undefined
        if (d.existingId && typeof oldId === 'string') rewriter.merge(oldId, d.existingId)
      }
    }

    const flush = async (batch: Record<string, unknown>[]) => {
      if (!batch.length) return
      const slice = vectorSlice(manifest.vectors, table)
      if (!slice) return write(batch)
      const r = await applyVectorImport(slice, embedding, { [table]: batch }, {
        writeRows: async (_t, out) => write([...out]),
        queueReembed: (t, out) => ports.queueReembed(t, out),
      })
      report.vectors.reused += r.reused
      report.vectors.reembed += r.reembed
    }

    let batch: Record<string, unknown>[] = []
    for await (const raw of readZipJsonLines(file, entry)) {
      if (table === 'user' && !(raw.kind === 'coworker')) {
        keptOwn++
        continue
      }
      if (table === 'kernel_principals' && !(typeof raw.id === 'string' && coworkers.has(raw.id))) {
        keptOwn++
        continue
      }
      const unknown = Object.keys(raw).filter((k) => k !== '_unsealed' && !known.has(k))
      if (unknown.length) {
        throw new ImportRefusedError(`${table}.${unknown.join(`, ${table}.`)} is not a column here: the export comes from another version. Update this install to ${manifest.appVersion} or newer first.`)
      }
      const sealed = await resealRow(table, VERBATIM_TABLES.has(table) ? raw : rewriter.row(raw), ports.seal)
      if ('skip' in sealed) {
        skip(sealed.skip)
        continue
      }
      const row = sealed.row
      for (const g of generated) delete row[g]
      if (cycleKeys.length) {
        const keep: Record<string, unknown> = {}
        for (const c of spec.primaryKey) keep[c] = row[c]
        let any = false
        for (const f of cycleKeys)
          for (const c of f.columns) {
            if (row[c] != null) any = true
            keep[c] = row[c]
            row[c] = null
          }
        if (any) (relinkRows.get(table) ?? relinkRows.set(table, []).get(table)!).push(keep)
      }
      batch.push(row)
      if (batch.length >= BATCH) {
        await flush(batch)
        batch = []
      }
    }
    await flush(batch)
    if (keptOwn) report.keptOwn.push({ table, rows: keptOwn })
    for (const [reason, n] of skippedWhy) report.skipped.push({ table, rows: n, reason })
    report.tables.push(tr)
    total += tr.rows
    done += 1
    await ports.progress({ phase: 'tables', table, tablesDone: done, tablesTotal: order.length, rows: total })
  }

  await ports.progress({ phase: 'finishing', table: null, tablesDone: done, tablesTotal: order.length, rows: total })
  for (const f of deferred) {
    const pending = relinkRows.get(f.table)
    if (!pending?.length) continue
    // Cycle keys point at rows written under their exported ids, or merged onto existing ones.
    const r = await ports.relink(f.table, f, target.tables[f.table].primaryKey, pending.map((p) => rewriter.row(p)))
    const tr = report.tables.find((x) => x.table === f.table)!
    tr.unlinked += r.unlinked
  }

  await ports.progress({ phase: 'files', table: null, tablesDone: done, tablesTotal: order.length, rows: total })
  report.files = await importFiles(input, ports, report)
  await ports.finish()
  for (const [table, queued] of Object.entries(await ports.reembedding())) if (queued) report.reembedding[table] = { queued, done: 0 }
  await ports.progress({ phase: 'graph', table: null, tablesDone: done, tablesTotal: order.length, rows: total })
  report.graph = await ports.rebuildGraph()
  return report
}

/** The blob stores the export's files/blobs/<store>/ go back into (export/company/files.ts). */
export const BLOB_STORES = ['drive', 'mail-assets', 'brand-social', 'profile', 'company', 'archive'] as const

async function importFiles(input: CompanyImportInput, ports: ImportPorts, report: CompanyImportReport): Promise<number> {
  let n = 0
  let extensions = 0
  for (const [path, entry] of input.index) {
    if (!path.startsWith('files/')) continue
    const rest = path.slice('files/'.length)
    if (rest.startsWith('drive/')) {
      // A live Drive file under its folder path: its name here is the sha256 of its bytes, as drive_file.sha256 says.
      await ports.putBlob('drive', readZipEntry(input.file, entry))
      n++
      continue
    }
    const blob = /^blobs\/([a-z-]+)\/([0-9a-f]{64})$/.exec(rest)
    if (blob) {
      const [, store, sha] = blob
      if (!(BLOB_STORES as readonly string[]).includes(store)) throw new ImportRefusedError(`The archive has blobs for an unknown store ${store}.`)
      const written = await ports.putBlob(store, readZipEntry(input.file, entry))
      if (written !== sha) throw new ImportRefusedError(`files/${rest} does not hash to its name (${written}); the archive is damaged.`)
      n++
      continue
    }
    if (rest.startsWith('extensions/')) {
      extensions++
      continue
    }
    throw new ImportRefusedError(`The archive has a file this import does not know where to put: ${path}.`)
  }
  if (extensions) {
    report.skipped.push({
      table: 'files/extensions',
      rows: extensions,
      reason: 'company modules’ data repository files: the import writes no git history; copy them into the new install’s company data repository',
    })
  }
  return n
}
