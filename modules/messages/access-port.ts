import type { DirectoryGroup, ModuleAccess, ModuleDirectory } from 'eigen-sdk/official'

/**
 * The messages module's one seam onto the access contract
 * (plan/phase-workspace.md §2; the core's, `accessOf(ctx)`). Messages codes against
 * `AccessPort`; `accessPortFrom` adapts the real module, `FakeAccessPort`
 * stands in for unit tests.
 *
 * Mapping (C1): public channel = a company grant (view = read, edit = post);
 * private channel = people/group grants; the creator gets manage. DMs never
 * go through here (membership rows).
 */

export type AccessResourceType = 'channel' | 'folder' | 'file'
export type AccessLevel = 'view' | 'edit' | 'manage'
export type GrantSubject = { kind: 'user'; userId: string } | { kind: 'group'; groupId: string } | { kind: 'company' }
export type Grant = { resourceType: AccessResourceType; resourceId: string; subject: GrantSubject; level: AccessLevel }
export type GrantInput = { subject: GrantSubject; level: AccessLevel }

export type AccessGroup = { id: string; name: string; memberIds: string[] }

export type AccessPort = {
  /** Owner/admin always manage; otherwise the strongest grant. Fail closed. */
  canAccess(userId: string, resourceType: AccessResourceType, resourceId: string, level: AccessLevel): Promise<boolean>
  /** The ids among these on which the user holds `level`: `canAccess` for each, in a few reads. */
  canAccessMany(userId: string, resourceType: AccessResourceType, resourceIds: readonly string[], level: AccessLevel): Promise<Set<string>>
  /** The actor needs view. */
  listGrants(actorId: string, resourceType: AccessResourceType, resourceId: string): Promise<Grant[]>
  /** Replaces the full set; the actor needs manage. */
  setGrants(actorId: string, resourceType: AccessResourceType, resourceId: string, grants: GrantInput[]): Promise<void>
  /**
   * The first grant set of a resource the actor has just created (a member
   * creating a channel holds no manage grant yet). Refuses once grants exist.
   */
  initGrants(creatorId: string, resourceType: AccessResourceType, resourceId: string, grants: GrantInput[]): Promise<void>
  /** Groups people can invite. */
  listGroups(): Promise<AccessGroup[]>
}

const RANK: Record<AccessLevel, number> = { view: 1, edit: 2, manage: 3 }
export const levelSatisfies = (held: AccessLevel, wanted: AccessLevel) => RANK[held] >= RANK[wanted]

/** Adapter over the real access module. */
export function accessPortFrom(deps: {
  access: Pick<ModuleAccess, 'canAccess' | 'canAccessMany' | 'listGrants' | 'setGrants' | 'initializeGrants'>
  listGroups: () => Promise<AccessGroup[]>
}): AccessPort {
  const { access } = deps
  return {
    canAccess: (u, t, id, level) => access.canAccess(u, t, id, level),
    canAccessMany: (u, t, ids, level) => access.canAccessMany(u, t, ids, level),
    listGrants: (a, t, id) => access.listGrants(a, t, id),
    async setGrants(a, t, id, grants) {
      await access.setGrants(a, t, id, grants)
    },
    async initGrants(creatorId, t, id, grants) {
      // An owner/admin creator already manages it; a member creator sets the first grants (refused once any exist).
      if (await access.canAccess(creatorId, t, id, 'manage')) await access.setGrants(creatorId, t, id, grants)
      else await access.initializeGrants(creatorId, t, id, grants)
    },
    listGroups: deps.listGroups,
  }
}

/** The live port: the core's access contract (its store and audit) and the member groups, from the module's context. */
export async function liveAccessPort(
  access: ModuleAccess,
  directory: Pick<ModuleDirectory, 'groups'>,
  channelExists: (id: string) => Promise<boolean>,
  channelsAmong: (ids: readonly string[]) => Promise<Set<string>>,
): Promise<AccessPort> {
  await access.registerResourceResolver('channel', channelExists, channelsAmong)
  return accessPortFrom({
    access,
    listGroups: async () => (await directory.groups()).map((g: DirectoryGroup) => ({ id: g.id, name: g.name, memberIds: g.memberIds })),
  })
}

/** In-memory AccessPort for tests: grants + roles + groups, contract semantics. */
export class FakeAccessPort implements AccessPort {
  readonly grants = new Map<string, Grant[]>()
  readonly roles = new Map<string, 'owner' | 'admin' | 'member'>()
  groups: AccessGroup[] = []

  private key(t: AccessResourceType, id: string) {
    return `${t}:${id}`
  }

  async canAccess(userId: string, t: AccessResourceType, id: string, level: AccessLevel): Promise<boolean> {
    const role = this.roles.get(userId)
    if (!role) return false
    const grants = this.grants.get(this.key(t, id))
    if (!grants) return false
    if (role === 'owner' || role === 'admin') return true
    return grants.some((g) => {
      const s = g.subject
      const applies =
        s.kind === 'company' ||
        (s.kind === 'user' && s.userId === userId) ||
        (s.kind === 'group' && this.groups.some((gr) => gr.id === s.groupId && gr.memberIds.includes(userId)))
      return applies && levelSatisfies(g.level, level)
    })
  }

  async canAccessMany(userId: string, t: AccessResourceType, ids: readonly string[], level: AccessLevel): Promise<Set<string>> {
    const out = new Set<string>()
    for (const id of ids) if (await this.canAccess(userId, t, id, level)) out.add(id)
    return out
  }

  async listGrants(actorId: string, t: AccessResourceType, id: string): Promise<Grant[]> {
    if (!(await this.canAccess(actorId, t, id, 'view'))) throw new Error('forbidden')
    return [...(this.grants.get(this.key(t, id)) ?? [])]
  }

  async setGrants(actorId: string, t: AccessResourceType, id: string, grants: GrantInput[]): Promise<void> {
    if (!(await this.canAccess(actorId, t, id, 'manage'))) throw new Error('forbidden')
    this.grants.set(this.key(t, id), grants.map((g) => ({ resourceType: t, resourceId: id, ...g })))
  }

  async initGrants(_creator: string, t: AccessResourceType, id: string, grants: GrantInput[]): Promise<void> {
    if (this.grants.has(this.key(t, id))) throw new Error('already has grants')
    this.grants.set(this.key(t, id), grants.map((g) => ({ resourceType: t, resourceId: id, ...g })))
  }

  async listGroups(): Promise<AccessGroup[]> {
    return this.groups
  }
}
