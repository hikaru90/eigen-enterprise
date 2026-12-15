import type { TablePlan } from './plan'

/**
 * The brain's vectors travel with the company export (owner decision 2026-12-04, wish "port data
 * that has been ingested into the company brain so it does not have to be reindexed on transport";
 * it replaces the 2026-11-23 "embeddings are derived, leave them out"). Vectors are derived but
 * portable: the export carries them with a manifest naming the embedding model and dimensions per
 * table, and an import reuses them only when the target install embeds with the same model and
 * dimensions. Otherwise the vectors are dropped and exactly those rows go to the normal embedding
 * path again. A vector without its model is never trusted.
 */

export type EmbeddingIdentity = { model: string | null; dimensions: number }
export type VectorColumn = { column: string; dimensions: number }
/** table → its pgvector columns with their declared dimensions (from the catalog). */
export type VectorColumns = Record<string, readonly VectorColumn[]>

export type VectorTableManifest = { table: string; model: string | null; columns: VectorColumn[] }
export type VectorManifest = { model: string | null; dimensions: number; tables: VectorTableManifest[] }

/**
 * Tables whose rows can't exist without their vector: tables that hold nothing but a row's vector
 * (keyed by its owner), and the brain's content (embedding NOT NULL). On a model mismatch such a
 * row is not written at all and is queued instead: its compiler embeds whatever has no vector (the
 * wiki pass embeds pages whose embedding is missing, brain/wiki/worker.ts; message search embeds
 * messages without one; the graph compiler compiles a brain item again when its consumer state is
 * pending — import/company/live.ts).
 */
export const VECTOR_ONLY_TABLES: ReadonlySet<string> = new Set(['brain_wiki_page_embedding', 'message_embeddings', 'brain_content'])

/** The manifest for the exported tables that carry a vector column. Pure; a column the model can't have made fails loud. */
export function vectorManifest(plan: readonly TablePlan[], columns: VectorColumns, embedding: EmbeddingIdentity): VectorManifest {
  const tables: VectorTableManifest[] = []
  for (const p of plan) {
    if (p.export !== 'rows') continue
    const cols = columns[p.table]
    if (!cols?.length) continue
    for (const c of cols) {
      if (c.dimensions !== embedding.dimensions) {
        throw new Error(
          `${p.table}.${c.column} holds ${c.dimensions}-dimension vectors but the install embeds with ${embedding.dimensions}; the export can't say which model made them`,
        )
      }
    }
    tables.push({ table: p.table, model: embedding.model, columns: cols.map((c) => ({ ...c })) })
  }
  return { model: embedding.model, dimensions: embedding.dimensions, tables }
}

export type VectorImportDecision = VectorTableManifest & { action: 'reuse' | 'reembed'; reason: string }

/** Per table: reuse the stored vectors (same model and dimensions) or re-embed. Pure. */
export function planVectorImport(manifest: VectorManifest, target: EmbeddingIdentity): VectorImportDecision[] {
  return manifest.tables.map((t) => {
    const dims = t.columns.every((c) => c.dimensions === target.dimensions)
    const same = t.model !== null && target.model !== null && t.model === target.model && dims
    const reason = same
      ? `made with ${t.model}, the model this install embeds with`
      : `made with ${t.model ?? 'an unrecorded model'} (${t.columns.map((c) => c.dimensions).join('/')} dims); this install embeds with ${target.model ?? 'no model yet'} (${target.dimensions} dims)`
    return { ...t, action: same ? 'reuse' : 'reembed', reason }
  })
}

export type VectorImportPorts = {
  /** Writes imported rows; `indexed: true` = their vectors are current, the intake must not embed them again. */
  writeRows(table: string, rows: readonly Record<string, unknown>[], opts: { indexed: boolean }): Promise<void>
  /** Hands rows whose vectors were dropped to the normal embedding path. */
  queueReembed(table: string, rows: readonly Record<string, unknown>[]): Promise<void>
}

const hasVector = (row: Record<string, unknown>, cols: readonly VectorColumn[]) => cols.some((c) => row[c.column] != null)

/**
 * Imports the vector-carrying tables of an export. Rows of tables outside the manifest are not
 * this function's business. Returns how many rows kept their vectors and how many were queued.
 */
export async function applyVectorImport(
  manifest: VectorManifest,
  target: EmbeddingIdentity,
  rowsByTable: Record<string, readonly Record<string, unknown>[]>,
  ports: VectorImportPorts,
): Promise<{ reused: number; reembed: number }> {
  let reused = 0
  let reembed = 0
  for (const d of planVectorImport(manifest, target)) {
    const rows = rowsByTable[d.table] ?? []
    if (d.action === 'reuse') {
      reused += rows.filter((r) => hasVector(r, d.columns)).length
      if (rows.length) await ports.writeRows(d.table, rows, { indexed: true })
      continue
    }
    const stripped = rows.map((r) => {
      const out = { ...r }
      for (const c of d.columns) if (c.column in out) out[c.column] = null
      return out
    })
    const queue = stripped.filter((_, i) => hasVector(rows[i], d.columns))
    reembed += queue.length
    if (!VECTOR_ONLY_TABLES.has(d.table) && stripped.length) await ports.writeRows(d.table, stripped, { indexed: false })
    if (queue.length) await ports.queueReembed(d.table, queue)
  }
  return { reused, reembed }
}
