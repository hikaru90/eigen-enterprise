import type postgres from 'postgres'
import type { ToolVectorStore } from '$lib/kernel/tool-search'
import { createAdminSql } from '$lib/server/job-queue/admin-db'

/**
 * Storage behind kernel.tool_search's vector index (tool_vector, migration 0303). The vectors
 * belong to no person, so they are read and written on a short-lived admin connection.
 */

/** Rows no process has used for this long belong to tool texts or models that are gone. */
const KEEP_DAYS = 30

export function vectorToBytes(vector: Float32Array): Buffer {
  const bytes = Buffer.alloc(vector.length * 4)
  vector.forEach((value, i) => bytes.writeFloatLE(value, i * 4))
  return bytes
}

export function bytesToVector(bytes: Uint8Array): Float32Array {
  if (bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) {
    throw new Error(`tool_vector.vector holds ${bytes.byteLength} bytes; it must be a list of 4-byte numbers.`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from({ length: bytes.byteLength / 4 }, (_, i) => view.getFloat32(i * 4, true))
}

/** The stored vectors of `keys` (missing ones are left out); marks them as used, at most once a day. */
export async function readToolVectors(sql: postgres.ISql, keys: string[]): Promise<Map<string, Float32Array>> {
  const rows = await sql<{ key: string; vector: Buffer }[]>`SELECT key, vector FROM tool_vector WHERE key = ANY(${keys}::text[])`
  await sql`UPDATE tool_vector SET used_at = now() WHERE key = ANY(${keys}::text[]) AND used_at < now() - interval '1 day'`
  return new Map(rows.map((row) => [row.key, bytesToVector(row.vector)]))
}

/** Keeps the vectors and deletes the rows nobody has used for KEEP_DAYS. */
export async function writeToolVectors(sql: postgres.ISql, vectors: ReadonlyMap<string, Float32Array>): Promise<void> {
  if (vectors.size === 0) return
  const rows = [...vectors].map(([key, vector]) => ({ key, vector: vectorToBytes(vector) }))
  // Sorted: two processes writing the same keys (both slots of an update) lock them in one order.
  rows.sort((a, b) => (a.key < b.key ? -1 : 1))
  await sql`INSERT INTO tool_vector ${sql(rows, 'key', 'vector')} ON CONFLICT (key) DO UPDATE SET used_at = now()`
  await sql`DELETE FROM tool_vector WHERE used_at < now() - make_interval(days => ${KEEP_DAYS})`
}

async function withAdminSql<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = createAdminSql(1)
  try {
    return await run(sql)
  } finally {
    await sql.end()
  }
}

/** One write at a time: a cold index finishes many batches at once, each would open a connection. */
let writes: Promise<unknown> = Promise.resolve()

export const liveToolVectorStore: ToolVectorStore = {
  load: (keys) => withAdminSql((sql) => readToolVectors(sql, keys)),
  save: (vectors) => {
    const write = writes.then(() => withAdminSql((sql) => writeToolVectors(sql, vectors)))
    writes = write.catch(() => {}) // the caller gets this write's error; the next write still runs
    return write
  },
}
