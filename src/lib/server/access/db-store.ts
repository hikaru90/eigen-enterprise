import { randomUUID } from 'node:crypto'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { messageConversations, messageDriveFolders } from '$lib/server/db/messages.schema'
import { accessGrant, memberGroup, memberGroupMember } from '$lib/server/db/team.schema'
import type { MemberRole } from '$lib/server/auth/user-role'
import type { AccessStore } from './service'
import type { Grant, Subject } from './types'

/** Ids per IN (…) statement (Postgres binds at most 65,535 parameters). */
const GRANT_IN_CHUNK = 5_000

type GrantRow = typeof accessGrant.$inferSelect

function toGrant(r: GrantRow): Grant {
  const subject: Subject =
    r.subjectKind === 'user'
      ? { kind: 'user', userId: r.subjectUserId! }
      : r.subjectKind === 'group'
        ? { kind: 'group', groupId: r.subjectGroupId! }
        : { kind: 'company' }
  return { resourceType: r.resourceType, resourceId: r.resourceId, subject, level: r.level }
}

/** AccessStore over Postgres (access_grant, member_group_member, user.role). */
export const dbAccessStore: AccessStore = {
  async userRole(userId) {
    const [row] = await authDb.select({ role: user.role }).from(user).where(eq(user.id, userId)).limit(1)
    return (row?.role as MemberRole | undefined) ?? null
  },
  async groupIdsOf(userId) {
    const rows = await authDb.select({ id: memberGroupMember.groupId }).from(memberGroupMember).where(eq(memberGroupMember.userId, userId))
    return rows.map((r) => r.id)
  },
  async grantsTo(userId, groupIds, types) {
    if (types.length === 0) return []
    const subject = or(
      eq(accessGrant.subjectKind, 'company'),
      and(eq(accessGrant.subjectKind, 'user'), eq(accessGrant.subjectUserId, userId)),
      ...(groupIds.length > 0 ? [and(eq(accessGrant.subjectKind, 'group'), inArray(accessGrant.subjectGroupId, [...groupIds]))] : []),
    )
    const rows = await authDb
      .select()
      .from(accessGrant)
      .where(and(inArray(accessGrant.resourceType, [...types]), subject))
    return rows.map(toGrant)
  },
  async grantsOn(targets) {
    if (targets.length === 0) return []
    // One IN (…) per resource type and chunk (not one OR per resource): a Drive listing asks for thousands.
    const byType = new Map<Grant['resourceType'], string[]>()
    for (const t of targets) {
      const ids = byType.get(t.resourceType) ?? []
      ids.push(t.resourceId)
      byType.set(t.resourceType, ids)
    }
    const out: Grant[] = []
    for (const [type, all] of byType) {
      const ids = [...new Set(all)]
      for (let i = 0; i < ids.length; i += GRANT_IN_CHUNK) {
        const rows = await authDb
          .select()
          .from(accessGrant)
          .where(and(eq(accessGrant.resourceType, type), inArray(accessGrant.resourceId, ids.slice(i, i + GRANT_IN_CHUNK))))
        out.push(...rows.map(toGrant))
      }
    }
    return out
  },
  async replaceGrants(resourceType, resourceId, grants, grantedBy) {
    await authDb.transaction(async (tx) => {
      await tx.delete(accessGrant).where(and(eq(accessGrant.resourceType, resourceType), eq(accessGrant.resourceId, resourceId)))
      if (grants.length === 0) return
      await tx.insert(accessGrant).values(
        grants.map((g) => ({
          id: randomUUID(),
          resourceType,
          resourceId,
          subjectKind: g.subject.kind,
          subjectUserId: g.subject.kind === 'user' ? g.subject.userId : null,
          subjectGroupId: g.subject.kind === 'group' ? g.subject.groupId : null,
          level: g.level,
          grantedBy,
        })),
      )
    })
  },
  async existingUserIds(ids) {
    if (ids.length === 0) return new Set()
    const rows = await authDb.select({ id: user.id }).from(user).where(inArray(user.id, ids))
    return new Set(rows.map((r) => r.id))
  },
  async existingGroupIds(ids) {
    if (ids.length === 0) return new Set()
    const rows = await authDb.select({ id: memberGroup.id }).from(memberGroup).where(inArray(memberGroup.id, ids))
    return new Set(rows.map((r) => r.id))
  },
  /** A DM's attachment folder: Messages' folder row for a conversation of kind `dm` (the marker; never the folder name). */
  async participantOnlyFolders(folderIds) {
    const out = new Set<string>()
    for (let i = 0; i < folderIds.length; i += GRANT_IN_CHUNK) {
      const rows = await authDb
        .select({ folderId: messageDriveFolders.folderId })
        .from(messageDriveFolders)
        .innerJoin(messageConversations, sql`${messageConversations.id}::text = ${messageDriveFolders.scope}`)
        .where(and(eq(messageConversations.kind, 'dm'), inArray(messageDriveFolders.folderId, [...folderIds.slice(i, i + GRANT_IN_CHUNK)])))
      for (const r of rows) out.add(r.folderId)
    }
    return out
  },
}
