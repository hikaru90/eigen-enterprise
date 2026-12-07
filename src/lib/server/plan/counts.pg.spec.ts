import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { memories, storageBytes } from './counts'

/** The plan's company-wide counts against the real schema. Rolled back. Needs DATABASE_URL with migrations applied. */
const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('plan counts (Postgres)', () => {
  let sql: postgres.Sql
  beforeAll(() => {
    sql = postgres(url!, { max: 1, onnotice: () => {} })
  })
  afterAll(() => sql.end())

  it('files count by distinct blob; both counts are whole numbers', async () => {
    const undo = new Error('undo')
    await expect(
      sql.begin('isolation level repeatable read', async (tx) => {
        const before = await storageBytes(tx)
        await tx`INSERT INTO drive_blob_ref (sha256, size, refs) VALUES (${'f'.repeat(64)}, 12345, 3)`
        expect((await storageBytes(tx)) - before).toBe(12345)
        expect(Number.isSafeInteger(await memories(tx))).toBe(true)
        throw undo
      }),
    ).rejects.toBe(undo)
  })
})
