import type { AiTaskId } from '$lib/ai-usage/tasks'

/**
 * Re-embedding after a company import whose vectors another model made (wish 29a13de3: "vectors
 * reused when the model matches, only the affected items re-embedded otherwise"). applyVectorImport
 * (export/company/vectors.ts) writes those rows without their vector and hands them here; the import
 * queues them as jobs (COMPANY_IMPORT_REEMBED_JOB) once it is done, per table, per payer, at most
 * REEMBED_BATCH rows per job — one gateway call each, so cost tracking stays with the row's owner,
 * as on the normal write:
 *
 *   thought           normalized text, `memory.capture_embedding`, billed to the thought's owner
 *                     (capture/enrich-queued-thought.ts)
 *   canonical_entity  its label, `brain.entity_embedding`, billed to its owner (memory/entity-resolution.ts)
 *   temporal_event    its thought's vector (memory/temporal-graph-sync.ts takes the thought's
 *                     embedding); when the thought has none yet, the thought's text with
 *                     `memory.temporal_embedding` — the same path's own fallback
 *   brain_entity      its label, `brain.entity_embedding`, billed to the company owner on the company
 *                     provider (brain/graph/live.ts liveEnsureEntity)
 *
 * brain_content is not re-embedded here: its rows are not written at all and the graph compiler
 * compiles their items again (import/company/live.ts). The wiki's page vectors and message vectors
 * are embedded again by their own compilers. Any other table is refused loudly: no vector is dropped
 * without a path that makes it again.
 */

export const REEMBED_TABLES = ['thought', 'canonical_entity', 'temporal_event', 'brain_entity'] as const
export type ReembedTable = (typeof REEMBED_TABLES)[number]
/** Tables whose own compiler embeds a row without a vector again (nothing to queue). */
export const SELF_REEMBEDDING_TABLES: ReadonlySet<string> = new Set(['brain_content', 'brain_wiki_page_embedding', 'message_embeddings'])

export const REEMBED_BATCH = 100

export const REEMBED_TASK: Record<ReembedTable, AiTaskId> = {
  thought: 'memory.capture_embedding',
  canonical_entity: 'brain.entity_embedding',
  temporal_event: 'memory.temporal_embedding',
  brain_entity: 'brain.entity_embedding',
}

export const isReembedTable = (t: string): t is ReembedTable => (REEMBED_TABLES as readonly string[]).includes(t)

export type ReembedJob = { importId: string; table: ReembedTable; payer: string; ids: string[] }

/**
 * The jobs for the rows queued per table: thoughts before the temporal events that take their
 * vector, one payer per job, at most `batch` ids. Pure; a table without a path, a row without an id
 * or an owner, or brain entities without a company owner fail loud.
 */
export function planReembedJobs(
  importId: string,
  queued: ReadonlyMap<string, readonly Record<string, unknown>[]>,
  companyOwner: string | null,
  batch = REEMBED_BATCH,
): ReembedJob[] {
  for (const t of queued.keys()) {
    if (!isReembedTable(t)) throw new Error(`${t}: its vectors were made by another model and this install has no path that embeds them again.`)
  }
  const jobs: ReembedJob[] = []
  for (const table of REEMBED_TABLES) {
    const rows = queued.get(table) ?? []
    const byPayer = new Map<string, string[]>()
    for (const r of rows) {
      if (typeof r.id !== 'string') throw new Error(`${table}: a row queued for re-embedding has no id.`)
      let payer: string
      if (table === 'brain_entity') {
        if (!companyOwner) throw new Error('The company has no owner yet, so brain entities cannot be embedded again (their vectors are billed to the owner).')
        payer = companyOwner
      } else {
        if (typeof r.user_id !== 'string') throw new Error(`${table} ${r.id}: a row queued for re-embedding has no owner (user_id).`)
        payer = r.user_id
      }
      ;(byPayer.get(payer) ?? byPayer.set(payer, []).get(payer)!).push(r.id)
    }
    for (const [payer, ids] of byPayer) {
      for (let i = 0; i < ids.length; i += batch) jobs.push({ importId, table, payer, ids: ids.slice(i, i + batch) })
    }
  }
  return jobs
}

/** A job's payload, checked (it crossed the queue as JSON). */
export function parseReembedPayload(payload: Record<string, unknown>): Omit<ReembedJob, 'payer'> {
  const { importId, table, ids } = payload
  if (typeof importId !== 'string' || !importId) throw new Error('company import re-embed job: no importId')
  if (typeof table !== 'string' || !isReembedTable(table)) throw new Error(`company import re-embed job: unknown table ${String(table)}`)
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((i) => typeof i !== 'string')) throw new Error('company import re-embed job: no ids')
  return { importId, table, ids: ids as string[] }
}

/** A row still without its vector: the text to embed, or the vector to take over (a temporal event's thought). */
export type ReembedRow = { id: string; text: string | null; copy: number[] | null }

export type ReembedPorts = {
  /** The job's rows that still have no vector (a row embedded meanwhile, or gone, is not returned). */
  load(table: ReembedTable, ids: readonly string[]): Promise<ReembedRow[]>
  /** One batched gateway call, billed to the job's payer. */
  embed(texts: string[], task: AiTaskId): Promise<number[][]>
  /** Sets the vectors of rows that still have none; returns how many it set. */
  write(table: ReembedTable, rows: { id: string; embedding: number[] }[]): Promise<number>
}

/** Embeds one job's rows again. Idempotent: a repeated job finds nothing left to embed. */
export async function reembedRows(job: Pick<ReembedJob, 'table' | 'ids'>, ports: ReembedPorts): Promise<number> {
  const rows = await ports.load(job.table, job.ids)
  if (!rows.length) return 0
  const copies = rows.filter((r) => r.copy !== null).map((r) => ({ id: r.id, embedding: r.copy! }))
  const fresh = rows.filter((r) => r.copy === null)
  for (const r of fresh) {
    if (!r.text?.trim()) throw new Error(`${job.table} ${r.id}: there is no text to embed again.`)
  }
  const vectors = fresh.length ? await ports.embed(fresh.map((r) => r.text!), REEMBED_TASK[job.table]) : []
  if (vectors.length !== fresh.length) throw new Error(`${job.table}: ${fresh.length} texts sent to embed, ${vectors.length} vectors back.`)
  return ports.write(job.table, [...copies, ...fresh.map((r, i) => ({ id: r.id, embedding: vectors[i] }))])
}
