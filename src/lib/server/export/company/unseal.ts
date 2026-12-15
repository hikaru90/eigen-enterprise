/**
 * Encrypted texts in the export (plan/phase-export.md §3). A row every member
 * may read is sealed with the company key (shared-memory-keys.ts): a shared
 * project's task, an AI co-worker's thought, a note marked 'company', a shared
 * task closure's title, the company brain's content. The box holds that key,
 * so the export opens those envelopes and writes the plaintext into the plain
 * column (the ciphertext, useless anywhere else, is dropped). Private rows are
 * not in the export at all (rules.ts). An envelope of an exported row that is
 * not company-sealed (a re-key that never ran) stays sealed and is counted in
 * the manifest — never a silent gap.
 *
 * Format 3: every opened row says so in `_unsealed` (plain column → the value
 * that column held before, null when the plain column is not a real column),
 * so an import seals the same columns again with its own company key and puts
 * back what the plain column held (import/company/reseal.ts).
 */

/** One sealed column: the plain column it holds, whether the plaintext is JSON, and whether `plain` is a real column. */
export type SealedColumn = { sealed: string; plain: string; json?: true; virtual?: true }
/** Per table: whose key binds the envelope (its AAD owner) and the sealed columns. AAD = (owner, table, plain). */
export type SealedTable = { owner: (row: Record<string, unknown>) => unknown; columns: SealedColumn[] }

/** The brain's content is sealed for its owner, or for the company itself (brain/graph/live.ts sealSubject). */
const brainOwner = (row: Record<string, unknown>) => row.owner_user_id ?? 'company'

export const SEALED_COLUMNS: Record<string, SealedTable> = {
  thought: {
    owner: (row) => row.user_id,
    columns: [
      { sealed: 'raw_text_encrypted', plain: 'raw_text' },
      { sealed: 'normalized_text_encrypted', plain: 'normalized_text' },
      { sealed: 'metadata_encrypted', plain: 'metadata', json: true },
    ],
  },
  text_file: { owner: (row) => row.user_id, columns: [{ sealed: 'body_text_encrypted', plain: 'body_text' }] },
  // A shared closure's title (tasks/closures.ts: SEAL table task_closure, column title).
  task_closure: { owner: (row) => row.principal_id, columns: [{ sealed: 'title_encrypted', plain: 'title', virtual: true }] },
  // The company brain's content (brain/graph/live.ts: SEAL_TABLE brain_content, SEAL_COLUMN text).
  brain_content: { owner: brainOwner, columns: [{ sealed: 'sealed_text', plain: 'text', virtual: true }] },
}

export type EnvelopeAt = { userId: string; table: string; column: string; ciphertext: string }

/** Opens a company-sealed envelope; null when it is sealed with a member's own key. */
export type OpenEnvelope = (at: EnvelopeAt) => Promise<string | null>

export type UnsealCount = { unsealed: number; stillSealed: number }

export async function unsealRow(
  table: string,
  row: Record<string, unknown>,
  open: OpenEnvelope,
  count: UnsealCount,
): Promise<Record<string, unknown>> {
  const spec = SEALED_COLUMNS[table]
  if (!spec) return row
  let out = row
  for (const c of spec.columns) {
    const ciphertext = row[c.sealed]
    if (typeof ciphertext !== 'string') continue
    const userId = spec.owner(row)
    if (typeof userId !== 'string') throw new Error(`company export: ${table} row ${String(row.id)} has a sealed ${c.plain} but no owner`)
    const plain = await open({ userId, table, column: c.plain, ciphertext })
    if (plain === null) {
      count.stillSealed += 1
      continue
    }
    if (out === row) out = { ...row, _unsealed: {} }
    ;(out._unsealed as Record<string, unknown>)[c.plain] = c.virtual ? null : (row[c.plain] ?? null)
    out[c.plain] = c.json ? JSON.parse(plain) : plain
    delete out[c.sealed]
    count.unsealed += 1
  }
  return out
}
