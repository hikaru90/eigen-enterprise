import type { MemberRole } from '$lib/server/auth/user-role'
import type { AccessStore } from './service'
import type { Grant } from './types'

/** In-memory AccessStore (tests). */
export function memoryAccessStore(init: {
  users?: Record<string, MemberRole>
  groups?: Record<string, string[]>
  grants?: Grant[]
  /** Participant-only folder ids (a DM's attachment folder). */
  participantOnly?: string[]
} = {}): AccessStore & { users: Record<string, MemberRole>; groups: Record<string, string[]>; grants: Grant[]; participantOnly: Set<string> } {
  const s = {
    users: { ...init.users },
    groups: { ...init.groups },
    grants: [...(init.grants ?? [])],
    participantOnly: new Set(init.participantOnly ?? []),
    async userRole(id: string) {
      return s.users[id] ?? null
    },
    async groupIdsOf(userId: string) {
      return Object.entries(s.groups)
        .filter(([, members]) => members.includes(userId))
        .map(([id]) => id)
    },
    async grantsTo(userId: string, groupIds: readonly string[], types: readonly string[]) {
      return s.grants.filter(
        (g) =>
          types.includes(g.resourceType) &&
          (g.subject.kind === 'company' || (g.subject.kind === 'user' && g.subject.userId === userId) || (g.subject.kind === 'group' && groupIds.includes(g.subject.groupId))),
      )
    },
    async grantsOn(targets: ReadonlyArray<{ resourceType: string; resourceId: string }>) {
      return s.grants.filter((g) => targets.some((t) => t.resourceType === g.resourceType && t.resourceId === g.resourceId))
    },
    async replaceGrants(resourceType: string, resourceId: string, grants: Grant[]) {
      s.grants = [...s.grants.filter((g) => !(g.resourceType === resourceType && g.resourceId === resourceId)), ...grants]
    },
    async existingUserIds(ids: string[]) {
      return new Set(ids.filter((id) => id in s.users))
    },
    async existingGroupIds(ids: string[]) {
      return new Set(ids.filter((id) => id in s.groups))
    },
    async participantOnlyFolders(ids: readonly string[]) {
      return new Set(ids.filter((id) => s.participantOnly.has(id)))
    },
  }
  return s
}
