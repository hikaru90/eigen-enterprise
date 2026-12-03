import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { openWikiValue, sealWikiValue } from './seal'

const key = randomBytes(32)
const keyFor = async () => key
const db = {} as AppDatabase
const page = { table: 'brain_wiki_page' as const, id: '6d1f3c1e-0000-4000-8000-000000000001' }

/** Wiki page and revision text sealed at rest with the company key, bound to row and column (W5). */
describe('wiki sealing', () => {
  it('seals and opens a value; the stored form is not the plaintext', async () => {
    const sealed = await sealWikiValue(db, page, 'body', '# Acme\n\nAcme pays 40 EUR.', keyFor)
    expect(sealed).not.toContain('40 EUR')
    expect(await openWikiValue(db, page, 'body', sealed, keyFor)).toBe('# Acme\n\nAcme pays 40 EUR.')
  })

  it('a sealed value cannot be opened as another row, table or column', async () => {
    const sealed = await sealWikiValue(db, page, 'title', 'Acme', keyFor)
    await expect(openWikiValue(db, { ...page, id: '6d1f3c1e-0000-4000-8000-000000000002' }, 'title', sealed, keyFor)).rejects.toThrow()
    await expect(openWikiValue(db, { ...page, table: 'brain_wiki_revision' }, 'title', sealed, keyFor)).rejects.toThrow()
    await expect(openWikiValue(db, page, 'index_line', sealed, keyFor)).rejects.toThrow()
  })

  it('empty stays empty (a deleted revision’s body); an unsealed value fails loud', async () => {
    expect(await sealWikiValue(db, page, 'body', '', keyFor)).toBe('')
    expect(await openWikiValue(db, page, 'body', '', keyFor)).toBe('')
    await expect(openWikiValue(db, page, 'body', '# plain', keyFor)).rejects.toThrow('is not sealed')
  })
})
