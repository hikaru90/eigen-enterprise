import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bytesToVector, readToolVectors, vectorToBytes, writeToolVectors } from './store'

/** The tool search's kept vectors (migration 0303). Postgres cases run in a transaction that is rolled back. */

const url = process.env.DATABASE_URL?.trim()

class Rollback extends Error {}

describe('tool vector bytes', () => {
  it('round-trips float32 values and refuses a torn row', () => {
    const vector = Float32Array.from([0.1, -2.5, 0])
    expect(bytesToVector(vectorToBytes(vector))).toEqual(vector)
    expect(() => bytesToVector(new Uint8Array(3))).toThrow(/3 bytes/)
    expect(() => bytesToVector(new Uint8Array(0))).toThrow(/0 bytes/)
  })
})

describe.skipIf(!url)('tool_vector (Postgres)', () => {
  let sql: postgres.Sql
  const key = `tv_${Date.now().toString(36)}`

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 1, onnotice: () => {} })
  })
  afterAll(async () => {
    await sql.end()
  })

  it('returns what was kept, leaves unknown keys out, and drops rows unused for 30 days', async () => {
    await expect(
      sql.begin(async (tx) => {
        const old = `${key}_old`
        await writeToolVectors(tx, new Map([[old, Float32Array.from([1])]]))
        await tx`UPDATE tool_vector SET used_at = now() - interval '31 days' WHERE key = ${old}`
        const a = Float32Array.from([0.25, 0.5])
        await writeToolVectors(tx, new Map([[key, a]]))
        // Kept twice (both slots of an update): no conflict.
        await writeToolVectors(tx, new Map([[key, a]]))
        expect(await readToolVectors(tx, [key, old, `${key}_unknown`])).toEqual(new Map([[key, a]]))
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })

  it('a row in use is marked, so it is not dropped', async () => {
    await expect(
      sql.begin(async (tx) => {
        await writeToolVectors(tx, new Map([[key, Float32Array.from([1])]]))
        await tx`UPDATE tool_vector SET used_at = now() - interval '20 days' WHERE key = ${key}`
        await readToolVectors(tx, [key])
        const [row] = await tx<{ fresh: boolean }[]>`SELECT used_at > now() - interval '1 day' AS fresh FROM tool_vector WHERE key = ${key}`
        expect(row!.fresh).toBe(true)
        throw new Rollback()
      }),
    ).rejects.toBeInstanceOf(Rollback)
  })
})
