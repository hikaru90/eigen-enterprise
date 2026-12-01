import { inArray } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { formerMember } from '$lib/server/db/team.schema'
import { formerMemberLabel } from '$lib/members/former-member'

/**
 * Removed members' names (former_member, 0216 — Contribute 81f2b4a7), already
 * labelled for display: id → "Ana Silva (former member)". For showing who did
 * what only: a former member is never a member again (no access, not in any
 * directory, picker or permission check).
 */
export async function formerMemberNames(ids?: readonly string[]): Promise<Map<string, string>> {
  if (ids && ids.length === 0) return new Map()
  const q = authDb.select({ id: formerMember.userId, name: formerMember.name, email: formerMember.email }).from(formerMember)
  const rows = ids ? await q.where(inArray(formerMember.userId, [...ids])) : await q
  return new Map(rows.map((r) => [r.id, formerMemberLabel(r.name.trim() || r.email)]))
}

/** One removed member's display name; null = not someone who was removed (with their name kept). */
export async function formerMemberName(id: string): Promise<string | null> {
  return (await formerMemberNames([id])).get(id) ?? null
}
