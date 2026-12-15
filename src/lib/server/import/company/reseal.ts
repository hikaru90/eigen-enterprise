import { SEALED_COLUMNS } from '$lib/server/export/company/unseal'

/**
 * Sealed texts on import (owner decision 2026-12-15): the export opened company-sealed columns into
 * plaintext (export/company/unseal.ts) and named them in `_unsealed`. The import seals each one again
 * with this install's company key — the same envelope and binding (owner, table, column) the app
 * writes them with (crypto/tenant-encryption.ts encryptCompanyValueVia) — and puts back what the plain
 * column held before. Plaintext never lands where the app expects sealed data.
 *
 * A sealed column the export could not open (sealed with a member's own key on the old install) is
 * useless here: only the old install could open it, so its row is not imported (reported).
 */

export type SealAt = { userId: string; table: string; column: string; plaintext: string }
export type Seal = (at: SealAt) => Promise<string>

export type ResealResult = { row: Record<string, unknown> } | { skip: string }

export async function resealRow(table: string, row: Record<string, unknown>, seal: Seal): Promise<ResealResult> {
  const spec = SEALED_COLUMNS[table]
  const opened = (row._unsealed ?? {}) as Record<string, unknown>
  if (!spec) {
    if (row._unsealed !== undefined) throw new Error(`company import: ${table} has opened sealed columns but this install seals none there`)
    return { row }
  }
  const out: Record<string, unknown> = { ...row }
  delete out._unsealed
  for (const c of spec.columns) {
    if (c.plain in opened) {
      const userId = spec.owner(row)
      if (typeof userId !== 'string') throw new Error(`company import: ${table} row ${String(row.id)} has an opened ${c.plain} but no owner`)
      const value = row[c.plain]
      const plaintext = c.json ? JSON.stringify(value) : value
      if (typeof plaintext !== 'string') throw new Error(`company import: ${table} row ${String(row.id)}: the opened ${c.plain} is not text`)
      out[c.sealed] = await seal({ userId, table, column: c.plain, plaintext })
      if (c.virtual) delete out[c.plain]
      else out[c.plain] = opened[c.plain]
    } else if (typeof row[c.sealed] === 'string') {
      return { skip: 'sealed with a member’s own key on the old install (only that install could open it)' }
    }
  }
  return { row: out }
}
