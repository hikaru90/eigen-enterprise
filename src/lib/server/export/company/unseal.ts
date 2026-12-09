/**
 * Encrypted Memory texts in the export (plan/phase-export.md §3). A row every
 * member may read is sealed with the company key (shared-memory-keys.ts): a
 * shared project's task, an AI co-worker's thought, a note marked 'company'.
 * The box holds that key, so the export opens those envelopes and writes the
 * plaintext into the plain column (the ciphertext, useless anywhere else, is
 * dropped). A private row reaches this point already as metadata only
 * (`_private`), so its envelopes are never opened. An envelope of a
 * non-private row that is not company-sealed (a re-key that never ran) stays
 * sealed and is counted in the manifest — never a silent gap.
 */

/** Per table: sealed column → the plain column it holds, and whether the plaintext is JSON. */
export const SEALED_COLUMNS: Record<string, { sealed: string; plain: string; json?: true }[]> = {
  thought: [
    { sealed: 'raw_text_encrypted', plain: 'raw_text' },
    { sealed: 'normalized_text_encrypted', plain: 'normalized_text' },
    { sealed: 'metadata_encrypted', plain: 'metadata', json: true },
  ],
  text_file: [{ sealed: 'body_text_encrypted', plain: 'body_text' }],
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
  const cols = SEALED_COLUMNS[table]
  if (!cols || row._private === true) return row
  let out = row
  for (const c of cols) {
    const ciphertext = row[c.sealed]
    if (typeof ciphertext !== 'string') continue
    const userId = row.user_id
    if (typeof userId !== 'string') throw new Error(`company export: ${table} row ${String(row.id)} has a sealed ${c.plain} but no user_id`)
    const plain = await open({ userId, table, column: c.plain, ciphertext })
    if (plain === null) {
      count.stillSealed += 1
      continue
    }
    if (out === row) out = { ...row }
    out[c.plain] = c.json ? JSON.parse(plain) : plain
    delete out[c.sealed]
    count.unsealed += 1
  }
  return out
}
