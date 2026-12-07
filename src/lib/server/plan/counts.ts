import type postgres from 'postgres'

/** Company-wide amounts the plan limits (./gate.ts), on a connection that reads every row. */

/** Every distinct Drive blob (drive_blob_ref, kept exact by triggers) plus the mailboxes. */
export async function storageBytes(sql: postgres.Sql | postgres.TransactionSql): Promise<number> {
  const [row] = await sql<{ n: string }[]>`
    SELECT ((SELECT coalesce(sum(size), 0) FROM drive_blob_ref) + (SELECT coalesce(sum(size_bytes), 0) FROM inbox_messages))::text AS n`
  return Number(row!.n)
}

/**
 * What the company brain holds: every thought, and every item it learned from another module (its
 * brain_content). Memory's own items are the thoughts again, so they count once. Tasks are work, not memories.
 */
export async function memories(sql: postgres.Sql | postgres.TransactionSql): Promise<number> {
  const [row] = await sql<{ n: string }[]>`
    SELECT ((SELECT count(*) FROM thought WHERE category <> 'task') + (SELECT count(*) FROM brain_content WHERE source_module <> 'memory'))::text AS n`
  return Number(row!.n)
}
