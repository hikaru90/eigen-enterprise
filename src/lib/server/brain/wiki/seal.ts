import { isSealed } from '$lib/server/brain/intake/seal'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import type { AppDatabase } from '$lib/server/db/context'

/**
 * The company wiki sealed at rest (plan/phase-brain-wiki.md W5): brain_wiki_page.title, .index_line
 * and .body and the same columns of brain_wiki_revision, with the company data key — exactly like
 * brain_item (../intake/seal.ts): the wiki's audience is the whole company, every signed-in member
 * can open the company key. Each value is bound to its table, row id and column (AAD), so a sealed
 * value cannot be moved onto another page, revision or column. Slugs, kinds and entity keys stay
 * plain: they are the wiki's keys (like brain_item.source_id).
 *
 * An empty value (a deleted revision's body) stays empty. A non-empty value that is not sealed
 * fails loud on read: sealPlainWiki (./store.ts) seals rows written before W5 on the first tick.
 */

export type WikiSealedRow = { table: 'brain_wiki_page' | 'brain_wiki_revision'; id: string }
export type WikiSealedColumn = 'title' | 'index_line' | 'body'

type KeyFor = (db: AppDatabase) => Promise<Buffer>

const liveKey: KeyFor = async (db) => (await import('$lib/server/crypto/company-keys')).getOrCreateCompanyDekVia(db)

const aad = (row: WikiSealedRow, column: WikiSealedColumn) => `${row.table}|id:${row.id}|column:${column}`

export async function sealWikiValue(db: AppDatabase, row: WikiSealedRow, column: WikiSealedColumn, plaintext: string, keyFor: KeyFor = liveKey): Promise<string> {
  if (plaintext === '') return ''
  return encryptEnvelope(plaintext, await keyFor(db), aad(row, column), 'company')
}

export async function openWikiValue(db: AppDatabase, row: WikiSealedRow, column: WikiSealedColumn, stored: string, keyFor: KeyFor = liveKey): Promise<string> {
  if (stored === '') return ''
  if (!isSealed(stored)) throw new Error(`${row.table} ${row.id} ${column} is not sealed`)
  return decryptEnvelope(stored, await keyFor(db), aad(row, column))
}

export { isSealed }
