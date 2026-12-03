import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { sql, type SQL } from 'drizzle-orm'
import type { BrainAudience } from '$lib/server/brain/intake/types'

/**
 * Who may read what in the company graph (plan/phase-brain-wiki.md Appendix A). Content, mentions
 * and activity carry `access_keys`: `u:<user id>` for the owner and each audience member, `*` for
 * everyone. A reader holds `u:<their id>` and `*` (groups only once the intake carries them).
 * `brainAccessCondition` is the ONE filter every company-graph read uses, inside the SQL that picks
 * candidates — so access is decided before anything is ranked (access.query.spec.ts pins it).
 * RLS (0228) holds the same rule underneath.
 */

export const EVERYONE_KEY = '*'

export type BrainReader = { userId: string }

export function brainReaderKeys(reader: BrainReader): string[] {
  if (!reader.userId.trim()) throw new Error('A company-graph reader needs a user id.')
  return [`u:${reader.userId}`, EVERYONE_KEY]
}

export function accessKeysFor(item: { audience: BrainAudience; ownerUserId: string | null }): string[] {
  if (item.audience.kind === 'company') return [EVERYONE_KEY]
  if (item.audience.kind === 'owner') {
    if (!item.ownerUserId) throw new Error('An owner-only item needs an owner.')
    return [`u:${item.ownerUserId}`]
  }
  const ids = new Set(item.audience.userIds)
  if (item.ownerUserId) ids.add(item.ownerUserId)
  return [...ids].sort().map((id) => `u:${id}`)
}

/** `<column> && <reader keys>`: the reader may see the row. */
export function brainAccessCondition(column: AnyPgColumn | SQL, reader: BrainReader): SQL {
  const keys = brainReaderKeys(reader)
  return sql`${column} && ARRAY[${sql.join(
    keys.map((k) => sql`${k}`),
    sql`, `,
  )}]::text[]`
}
