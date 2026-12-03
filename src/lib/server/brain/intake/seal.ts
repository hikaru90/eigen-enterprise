import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import type { AppDatabase } from '$lib/server/db/context'
import type { BrainItemKey } from './types'

/**
 * brain_item.title and .text sealed at rest (plan/phase-brain-wiki.md W1): the company data key
 * (drizzle/0164, crypto/company-keys.ts), like other shared company content. Every item is sealed
 * with it, whatever its audience: the intake is the kernel's and both compilers read every item;
 * who may see an item is its audience (RLS + the compilers), not its key. Each value is bound to its
 * source item and column (AAD), so a sealed value cannot be moved onto another item.
 *
 * An empty value (a tombstone's emptied title and text) stays empty.
 */

export type SealedColumn = 'title' | 'text'

type KeyFor = (db: AppDatabase) => Promise<Buffer>

const liveKey: KeyFor = async (db) => (await import('$lib/server/crypto/company-keys')).getOrCreateCompanyDekVia(db)

const aad = (key: BrainItemKey, column: SealedColumn) =>
  `brain_item|module:${key.sourceModule}|kind:${key.sourceKind}|id:${key.sourceId}|column:${column}`

export async function sealBrainValue(db: AppDatabase, key: BrainItemKey, column: SealedColumn, plaintext: string, keyFor: KeyFor = liveKey): Promise<string> {
  if (plaintext === '') return ''
  return encryptEnvelope(plaintext, await keyFor(db), aad(key, column), 'company')
}

/** Opens a sealed value; a non-empty value that is not sealed fails loud (sealPlainBrainItems seals old rows first). */
export async function openBrainValue(db: AppDatabase, key: BrainItemKey, column: SealedColumn, stored: string, keyFor: KeyFor = liveKey): Promise<string> {
  if (stored === '') return ''
  if (!isSealed(stored)) throw new Error(`brain_item ${key.sourceModule}/${key.sourceKind}/${key.sourceId} ${column} is not sealed`)
  return decryptEnvelope(stored, await keyFor(db), aad(key, column))
}

/** Whether a stored value is a sealed envelope (structure check of our own format, not a text heuristic). */
export function isSealed(stored: string): boolean {
  if (!stored.startsWith('{')) return false
  try {
    const p = JSON.parse(stored) as Record<string, unknown>
    return p.v === 1 && typeof p.iv === 'string' && typeof p.tag === 'string' && typeof p.data === 'string' && p.k === 'company'
  } catch {
    return false
  }
}
