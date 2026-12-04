import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { isSealed, openBrainValue, sealBrainValue } from './seal'

const key = randomBytes(32)
const keyFor = async () => key
const db = {} as AppDatabase
const item = { sourceModule: 'drive', sourceKind: 'file', sourceId: 'f1' }

/** brain_item title/text sealed at rest with the company key, bound to item and column. */
describe('brain item sealing', () => {
  it('seals and opens a value; the stored form is not the plaintext', async () => {
    const sealed = await sealBrainValue(db, item, 'text', 'We charge per seat.', keyFor)
    expect(sealed).not.toContain('per seat')
    expect(isSealed(sealed)).toBe(true)
    expect(await openBrainValue(db, item, 'text', sealed, keyFor)).toBe('We charge per seat.')
  })

  it('a sealed value cannot be opened as another item or column', async () => {
    const sealed = await sealBrainValue(db, item, 'text', 'secret', keyFor)
    await expect(openBrainValue(db, { ...item, sourceId: 'f2' }, 'text', sealed, keyFor)).rejects.toThrow()
    await expect(openBrainValue(db, item, 'title', sealed, keyFor)).rejects.toThrow()
  })

  it('empty stays empty (a tombstone); an unsealed value fails loud', async () => {
    expect(await sealBrainValue(db, item, 'title', '', keyFor)).toBe('')
    expect(await openBrainValue(db, item, 'title', '', keyFor)).toBe('')
    await expect(openBrainValue(db, item, 'title', 'plain', keyFor)).rejects.toThrow('is not sealed')
  })
})
