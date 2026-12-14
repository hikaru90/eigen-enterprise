import { inArray } from 'drizzle-orm'
import { getDb } from '$lib/server/db'
import { user } from '$lib/server/db/schema'

/**
 * Who owns a shared project or note, as colleagues see it: the owner's display
 * name next to their item (plan/shared-memory-voice-agent-tools.md §1). The
 * user table is readable by every session (enable_rls.sql user_read_all).
 */
export type MemoryOwner = { id: string; name: string }

export async function ownerNamesOf(userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map()
  const rows = await getDb().select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids))
  const names = new Map(rows.map((row) => [row.id, row.name]))
  for (const id of ids) {
    if (!names.has(id)) throw new Error(`memory owner ${id} is no user`)
  }
  return names
}

/** Whose thought it is, as a reader sees it: name and kind (a person, or an AI co-worker; plan/phase-ai-coworkers.md §7). */
export type ThoughtOwner = { id: string; name: string; kind: 'human' | 'coworker' }

export async function thoughtOwnersOf(userIds: string[]): Promise<Map<string, ThoughtOwner>> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return new Map()
  const rows = await getDb()
    .select({ id: user.id, name: user.name, kind: user.kind })
    .from(user)
    .where(inArray(user.id, ids))
  const owners = new Map(rows.map((row) => [row.id, { id: row.id, name: row.name, kind: row.kind }]))
  for (const id of ids) {
    if (!owners.has(id)) throw new Error(`memory owner ${id} is no user`)
  }
  return owners
}

export async function ownerNameOf(userId: string): Promise<string> {
  return (await ownerNamesOf([userId])).get(userId)!
}

/**
 * Owner names as a reader sees them (phase-privacy-mode.md P3): with privacy mode on, a hidden
 * owner reads "Hidden person". For what is shown only — never for what is stored (the brain's
 * intake keeps reading ownerNamesOf).
 */
export async function shownOwnerNamesOf(readerId: string, userIds: string[]): Promise<Map<string, string>> {
  const { livePrivacy } = await import('$lib/server/privacy')
  const [names, privacy] = await Promise.all([ownerNamesOf(userIds), livePrivacy(readerId)])
  return privacy.maskNames(names)
}

/** One owner's name as a reader sees it (shownOwnerNamesOf). */
export async function shownOwnerNameOf(readerId: string, userId: string): Promise<string> {
  return (await shownOwnerNamesOf(readerId, [userId])).get(userId)!
}

/** Thought owners as a reader sees them: a hidden owner's name masked (privacy mode). */
export async function shownThoughtOwnersOf(readerId: string, userIds: string[]): Promise<Map<string, ThoughtOwner>> {
  const { livePrivacy } = await import('$lib/server/privacy')
  const [owners, privacy] = await Promise.all([thoughtOwnersOf(userIds), livePrivacy(readerId)])
  return new Map([...owners].map(([id, o]): [string, ThoughtOwner] => [id, privacy.maskPerson(o)]))
}

/** Adds `owner` ({ id, name }) to each item by its `ownerId`, as the reader sees it (privacy mode masks a hidden owner). */
export async function withOwners<T extends { ownerId: string }>(
  readerId: string,
  items: T[],
): Promise<Array<T & { owner: MemoryOwner }>> {
  const names = await shownOwnerNamesOf(readerId, items.map((item) => item.ownerId))
  return items.map((item) => ({ ...item, owner: { id: item.ownerId, name: names.get(item.ownerId)! } }))
}
