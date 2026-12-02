import { inArray } from 'drizzle-orm'
import { formerMemberLabel } from '$lib/members/former-member'
import { authDb } from '$lib/server/db/auth-db'
import { formerMember } from '$lib/server/db/team.schema'

/**
 * Removed members by id (former_member), labelled for display: id → "Former
 * member" (wish f3bd0f54, GDPR: no name or email is kept). For showing who did
 * what only: a former member is never a member again (no access, not in any
 * directory, picker or permission check).
 */
export async function formerMemberNames(ids?: readonly string[]): Promise<Map<string, string>> {
  if (ids && ids.length === 0) return new Map()
  const q = authDb.select({ id: formerMember.userId }).from(formerMember)
  const rows = ids ? await q.where(inArray(formerMember.userId, [...ids])) : await q
  return new Map(rows.map((r) => [r.id, formerMemberLabel()]))
}

/** One removed member's display label; null = not someone who was removed. */
export async function formerMemberName(id: string): Promise<string | null> {
  return (await formerMemberNames([id])).get(id) ?? null
}
