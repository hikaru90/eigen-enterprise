import { accessSubjectKey } from '../../../../contracts/sdk/official/access'
import type { CoreEventType } from '$lib/kernel/event-catalog'
import type { MemberRole } from '$lib/server/auth/user-role'
import {
  ACCESS_LEVELS,
  AccessError,
  LEVEL_RANK,
  RESOURCE_TYPES,
  type AccessLevel,
  type Grant,
  type ResourceChain,
  type ResourceType,
  type Subject,
} from './types'

/** Storage + identity the access rules need (Postgres in production, memory in tests). */
export type AccessStore = {
  /** The user's company role, or null when no such user exists. */
  userRole(userId: string): Promise<MemberRole | null>
  /** Ids of the groups the user belongs to. */
  groupIdsOf(userId: string): Promise<string[]>
  /** Every grant to this user, any of these groups or the whole company, on resources of these types. */
  grantsTo(userId: string, groupIds: readonly string[], resourceTypes: readonly ResourceType[]): Promise<Grant[]>
  /** Every grant on any of these resources. */
  grantsOn(targets: ReadonlyArray<{ resourceType: ResourceType; resourceId: string }>): Promise<Grant[]>
  /** Replace the full grant set of one resource (one transaction). */
  replaceGrants(resourceType: ResourceType, resourceId: string, grants: Grant[], grantedBy: string): Promise<void>
  /** Which of these user ids exist. */
  existingUserIds(ids: string[]): Promise<Set<string>>
  /** Which of these group ids exist. */
  existingGroupIds(ids: string[]): Promise<Set<string>>
  /**
   * Which of these folder ids are participant-only: a direct message's attachment folder
   * (Messages' `message_drive_folders` row for a `dm` conversation). Only its grants reach
   * what is in it; the owner/admin override does not (owner, 2026-12-09: admins see all of
   * Drive except DM attachments, which are the DM's participants' alone, like the DM itself).
   */
  participantOnlyFolders(folderIds: readonly string[]): Promise<Set<string>>
}

/** Whether a resource of this type with this id exists (registered by the owning module: Drive, Messages). */
export type ResourceResolver = (resourceId: string) => Promise<boolean>

/** Which of these ids exist, in one read (optional; without it `canAccessMany` asks the per-id resolver for each). */
export type ResourceBatchResolver = (resourceIds: readonly string[]) => Promise<Set<string>>

export type AccessAudit = (event: { type: CoreEventType; principalId: string; payload: Record<string, unknown> }) => Promise<void>

export type AccessDeps = {
  store: AccessStore
  audit: AccessAudit
  resolvers?: Partial<Record<ResourceType, ResourceResolver>>
}

const isType = (t: unknown): t is ResourceType => RESOURCE_TYPES.includes(t as ResourceType)
const isLevel = (l: unknown): l is AccessLevel => ACCESS_LEVELS.includes(l as AccessLevel)

/** The SDK's key (drive on the SDK, contracts/sdk/official/access.ts accessSubjectKey): one rule. */
export function subjectKey(s: Subject): string {
  return accessSubjectKey(s)
}

export function createAccess(deps: AccessDeps) {
  const resolvers: Partial<Record<ResourceType, ResourceResolver>> = { ...deps.resolvers }
  const batchResolvers: Partial<Record<ResourceType, ResourceBatchResolver>> = {}

  function registerResourceResolver(resourceType: ResourceType, resolve: ResourceResolver, resolveMany?: ResourceBatchResolver): void {
    if (!isType(resourceType)) throw new AccessError('unknown_resource_type', `unknown resource type: ${String(resourceType)}`)
    resolvers[resourceType] = resolve
    if (resolveMany) batchResolvers[resourceType] = resolveMany
    else delete batchResolvers[resourceType]
  }

  function resolverOf(resourceType: ResourceType): ResourceResolver {
    const resolve = resolvers[resourceType]
    // Fail loud: a module that stores resources must say how to recognise them.
    if (!resolve) throw new AccessError('unknown_resource_type', `no resolver registered for resource type "${resourceType}"`)
    return resolve
  }

  async function resourceExists(resourceType: ResourceType, resourceId: string): Promise<boolean> {
    return resolverOf(resourceType)(resourceId)
  }

  /** Which of these ids exist: the batch resolver when registered, else the per-id one for each. */
  async function existingResources(resourceType: ResourceType, resourceIds: readonly string[]): Promise<Set<string>> {
    const resolve = resolverOf(resourceType)
    const many = batchResolvers[resourceType]
    if (many) return many(resourceIds)
    const found = await Promise.all(resourceIds.map(async (id) => ((await resolve(id)) ? id : null)))
    return new Set(found.filter((id): id is string => id !== null))
  }

  function targetsOf(resourceType: ResourceType, resourceId: string, chain: ResourceChain | undefined) {
    const ancestors = chain?.ancestors ?? []
    if (ancestors.length > 0 && resourceType === 'channel') {
      throw new AccessError('invalid_chain', 'channels have no folder chain')
    }
    if (ancestors.some((a) => typeof a !== 'string' || a === '')) throw new AccessError('invalid_chain', 'folder chain has an empty id')
    return [
      { resourceType, resourceId },
      ...ancestors.map((id) => ({ resourceType: 'folder' as const, resourceId: id })),
    ]
  }

  /** The strongest level this user holds on the resource, or null. Fail closed on anything unknown. */
  /** Folder ids among these targets that are participant-only (no owner/admin override inside them). */
  async function participantOnlyAmong(targets: ReadonlyArray<{ resourceType: ResourceType; resourceId: string }>): Promise<Set<string>> {
    const ids = [...new Set(targets.filter((t) => t.resourceType === 'folder').map((t) => t.resourceId))]
    return ids.length === 0 ? new Set() : deps.store.participantOnlyFolders(ids)
  }

  async function effectiveLevel(
    userId: string,
    resourceType: ResourceType,
    resourceId: string,
    chain?: ResourceChain,
  ): Promise<AccessLevel | null> {
    if (!userId || !resourceId || !isType(resourceType)) return null
    const targets = targetsOf(resourceType, resourceId, chain)
    const role = await deps.store.userRole(userId)
    if (!role) return null
    if (!(await resourceExists(resourceType, resourceId))) return null
    if ((role === 'owner' || role === 'admin') && (await participantOnlyAmong(targets)).size === 0) return 'manage'
    const [groups, grants] = await Promise.all([deps.store.groupIdsOf(userId), deps.store.grantsOn(targets)])
    const groupSet = new Set(groups)
    let best: AccessLevel | null = null
    for (const g of grants) {
      const applies =
        g.subject.kind === 'company' ||
        (g.subject.kind === 'user' && g.subject.userId === userId) ||
        (g.subject.kind === 'group' && groupSet.has(g.subject.groupId))
      if (applies && (!best || LEVEL_RANK[g.level] > LEVEL_RANK[best])) best = g.level
    }
    return best
  }

  /** Validates a grant set (levels, subjects, no duplicates, existing users/groups) into full grants. */
  async function validated(
    resourceType: ResourceType,
    resourceId: string,
    grants: ReadonlyArray<{ subject: Subject; level: AccessLevel }>,
  ): Promise<Grant[]> {
    const seen = new Set<string>()
    const next: Grant[] = []
    for (const g of grants) {
      if (!isLevel(g.level)) throw new AccessError('invalid_grant', `unknown access level: ${String(g.level)}`)
      const s = g.subject
      if (!s || !['user', 'group', 'company'].includes(s.kind)) throw new AccessError('invalid_grant', 'unknown subject kind')
      const key = subjectKey(s)
      if (seen.has(key)) throw new AccessError('invalid_grant', `${key} is listed twice`)
      seen.add(key)
      const subject: Subject =
        s.kind === 'user' ? { kind: 'user', userId: s.userId } : s.kind === 'group' ? { kind: 'group', groupId: s.groupId } : { kind: 'company' }
      next.push({ resourceType, resourceId, subject, level: g.level })
    }
    const userIds = next.flatMap((g) => (g.subject.kind === 'user' ? [g.subject.userId] : []))
    const groupIds = next.flatMap((g) => (g.subject.kind === 'group' ? [g.subject.groupId] : []))
    const [users, groups] = await Promise.all([deps.store.existingUserIds(userIds), deps.store.existingGroupIds(groupIds)])
    for (const id of userIds) if (!users.has(id)) throw new AccessError('invalid_grant', `no such member: ${id}`)
    for (const id of groupIds) if (!groups.has(id)) throw new AccessError('invalid_grant', `no such group: ${id}`)

    return next
  }

  function auditPayload(resourceType: ResourceType, resourceId: string, before: Grant[], after: Grant[]) {
    return {
      resourceType,
      resourceId,
      before: before.map((g) => ({ subject: subjectKey(g.subject), level: g.level })),
      after: after.map((g) => ({ subject: subjectKey(g.subject), level: g.level })),
    }
  }

  /**
   * The first grant set of a resource its creator has just made (a member who
   * creates a folder or channel holds no manage grant yet). Allowed only while
   * the resource exists and has no grants at all; the creator must be a known
   * user. Validated and audited exactly like setGrants (access.grants_set,
   * principal = creator). Once any grant exists, changes go through setGrants.
   */
  async function initializeGrants(
    creatorId: string,
    resourceType: ResourceType,
    resourceId: string,
    grants: ReadonlyArray<{ subject: Subject; level: AccessLevel }>,
    chain?: ResourceChain,
  ): Promise<Grant[]> {
    if (!creatorId || !resourceId || !isType(resourceType)) throw new AccessError('forbidden', 'Unknown creator or resource.')
    targetsOf(resourceType, resourceId, chain)
    if (!(await deps.store.userRole(creatorId))) throw new AccessError('forbidden', 'Unknown creator.')
    if (!(await resourceExists(resourceType, resourceId))) throw new AccessError('forbidden', 'No such resource.')
    if ((await deps.store.grantsOn([{ resourceType, resourceId }])).length > 0) {
      throw new AccessError('forbidden', 'This already has grants; only people who manage it can change them.')
    }
    const next = await validated(resourceType, resourceId, grants)
    await deps.store.replaceGrants(resourceType, resourceId, next, creatorId)
    await deps.audit({ type: 'access.grants_set', principalId: creatorId, payload: auditPayload(resourceType, resourceId, [], next) })
    return next
  }

  async function canAccess(
    userId: string,
    resourceType: ResourceType,
    resourceId: string,
    level: AccessLevel,
    chain?: ResourceChain,
  ): Promise<boolean> {
    if (!isLevel(level)) return false
    const have = await effectiveLevel(userId, resourceType, resourceId, chain)
    return have !== null && LEVEL_RANK[have] >= LEVEL_RANK[level]
  }

  /**
   * The ids among `resourceIds` (flat resources: no folder chain) on which the user holds `level`:
   * for each id exactly what `canAccess` answers, with the user's role, groups and the grants read
   * once for all of them (a list of a few hundred channels is a handful of reads, not a few per channel).
   */
  async function canAccessMany(
    userId: string,
    resourceType: ResourceType,
    resourceIds: readonly string[],
    level: AccessLevel,
  ): Promise<Set<string>> {
    const out = new Set<string>()
    if (!userId || !isLevel(level) || !isType(resourceType)) return out
    const ids = [...new Set(resourceIds.filter((id) => typeof id === 'string' && id !== ''))]
    if (ids.length === 0) return out
    const role = await deps.store.userRole(userId)
    if (!role) return out
    const existing = await existingResources(resourceType, ids)
    const live = ids.filter((id) => existing.has(id))
    if (live.length === 0) return out
    let ruled = live
    if (role === 'owner' || role === 'admin') {
      const closed = resourceType === 'folder' ? await deps.store.participantOnlyFolders(live) : new Set<string>()
      for (const id of live) if (!closed.has(id)) out.add(id)
      ruled = live.filter((id) => closed.has(id))
      if (ruled.length === 0) return out
    }
    const [groups, grants] = await Promise.all([
      deps.store.groupIdsOf(userId),
      deps.store.grantsOn(ruled.map((resourceId) => ({ resourceType, resourceId }))),
    ])
    const groupSet = new Set(groups)
    for (const g of grants) {
      if (g.resourceType !== resourceType || !existing.has(g.resourceId)) continue
      const applies =
        g.subject.kind === 'company' ||
        (g.subject.kind === 'user' && g.subject.userId === userId) ||
        (g.subject.kind === 'group' && groupSet.has(g.subject.groupId))
      if (applies && LEVEL_RANK[g.level] >= LEVEL_RANK[level]) out.add(g.resourceId)
    }
    return out
  }

  /**
   * The strongest level the user holds on each resource (keyed `type:id`;
   * absent = none): for each exactly what `effectiveLevel` answers with that
   * chain, with the role, groups, existence and grants read once for all.
   */
  async function effectiveLevels(
    userId: string,
    refs: ReadonlyArray<{ resourceType: ResourceType; resourceId: string; ancestors?: readonly string[] }>,
  ): Promise<Map<string, AccessLevel>> {
    const out = new Map<string, AccessLevel>()
    const wanted = refs.filter((r) => r.resourceId && isType(r.resourceType))
    if (!userId || wanted.length === 0) return out
    const targets = wanted.map((r) => targetsOf(r.resourceType, r.resourceId, { ancestors: r.ancestors ?? [] }))
    const role = await deps.store.userRole(userId)
    if (!role) return out
    const existing = new Set<string>()
    const byType = new Map<ResourceType, string[]>()
    for (const r of wanted) {
      const ids = byType.get(r.resourceType) ?? []
      ids.push(r.resourceId)
      byType.set(r.resourceType, ids)
    }
    for (const [type, ids] of byType) for (const id of await existingResources(type, [...new Set(ids)])) existing.add(`${type}:${id}`)
    let live = wanted.map((r, i) => ({ key: `${r.resourceType}:${r.resourceId}`, targets: targets[i]! })).filter((r) => existing.has(r.key))
    if (role === 'owner' || role === 'admin') {
      // Everything but what sits in (or is) a participant-only folder: those go by their grants below.
      const closed = await participantOnlyAmong(live.flatMap((r) => r.targets))
      const isClosed = (r: (typeof live)[number]) => r.targets.some((t) => t.resourceType === 'folder' && closed.has(t.resourceId))
      for (const r of live) if (!isClosed(r)) out.set(r.key, 'manage')
      live = live.filter(isClosed)
    }
    if (live.length === 0) return out
    const unique = new Map<string, { resourceType: ResourceType; resourceId: string }>()
    for (const r of live) for (const t of r.targets) unique.set(`${t.resourceType}:${t.resourceId}`, t)
    const [groups, grants] = await Promise.all([deps.store.groupIdsOf(userId), deps.store.grantsOn([...unique.values()])])
    const groupSet = new Set(groups)
    const held = new Map<string, AccessLevel>()
    for (const g of grants) {
      const applies =
        g.subject.kind === 'company' ||
        (g.subject.kind === 'user' && g.subject.userId === userId) ||
        (g.subject.kind === 'group' && groupSet.has(g.subject.groupId))
      const key = `${g.resourceType}:${g.resourceId}`
      const cur = held.get(key)
      if (applies && (!cur || LEVEL_RANK[g.level] > LEVEL_RANK[cur])) held.set(key, g.level)
    }
    for (const r of live) {
      let best: AccessLevel | null = null
      for (const t of r.targets) {
        const have = held.get(`${t.resourceType}:${t.resourceId}`)
        if (have && (!best || LEVEL_RANK[have] > LEVEL_RANK[best])) best = have
      }
      if (best) out.set(r.key, best)
    }
    return out
  }

  /**
   * The resources of these types a grant names the user on (directly, via one
   * of their groups, or the whole company), or `everything` for the owner and
   * admins (they hold manage on all but participant-only folders: callers decide those per item
   * through effectiveLevel(s)). Unknown users get nothing.
   */
  async function grantedResources(
    userId: string,
    resourceTypes: readonly ResourceType[],
  ): Promise<{ everything: boolean; resources: Array<{ resourceType: ResourceType; resourceId: string }> }> {
    const none = { everything: false, resources: [] }
    if (!userId) return none
    const role = await deps.store.userRole(userId)
    if (!role) return none
    if (role === 'owner' || role === 'admin') return { everything: true, resources: [] }
    const types = resourceTypes.filter(isType)
    if (types.length === 0) return none
    const grants = await deps.store.grantsTo(userId, await deps.store.groupIdsOf(userId), types)
    const seen = new Map<string, { resourceType: ResourceType; resourceId: string }>()
    for (const g of grants) seen.set(`${g.resourceType}:${g.resourceId}`, { resourceType: g.resourceType, resourceId: g.resourceId })
    return { everything: false, resources: [...seen.values()] }
  }

  async function listGrants(
    actorId: string,
    resourceType: ResourceType,
    resourceId: string,
    chain?: ResourceChain,
  ): Promise<Grant[]> {
    if (!(await canAccess(actorId, resourceType, resourceId, 'view', chain))) {
      throw new AccessError('forbidden', "You don't have access to this.")
    }
    return deps.store.grantsOn([{ resourceType, resourceId }])
  }

  async function setGrants(
    actorId: string,
    resourceType: ResourceType,
    resourceId: string,
    grants: ReadonlyArray<{ subject: Subject; level: AccessLevel }>,
    chain?: ResourceChain,
  ): Promise<Grant[]> {
    if (!(await canAccess(actorId, resourceType, resourceId, 'manage', chain))) {
      throw new AccessError('forbidden', 'Only people who manage this can change who has access.')
    }
    const next = await validated(resourceType, resourceId, grants)
    const before = await deps.store.grantsOn([{ resourceType, resourceId }])
    await deps.store.replaceGrants(resourceType, resourceId, next, actorId)
    await deps.audit({
      type: 'access.grants_set',
      principalId: actorId,
      payload: {
        resourceType,
        resourceId,
        before: before.map((g) => ({ subject: subjectKey(g.subject), level: g.level })),
        after: next.map((g) => ({ subject: subjectKey(g.subject), level: g.level })),
      },
    })
    return next
  }

  /** Which of these folder ids are participant-only (see AccessStore.participantOnlyFolders). */
  async function participantOnlyFolders(folderIds: readonly string[]): Promise<Set<string>> {
    const ids = [...new Set(folderIds.filter((id) => typeof id === 'string' && id !== ''))]
    return ids.length === 0 ? new Set() : deps.store.participantOnlyFolders(ids)
  }

  return {
    canAccess,
    canAccessMany,
    effectiveLevel,
    effectiveLevels,
    grantedResources,
    listGrants,
    setGrants,
    initializeGrants,
    participantOnlyFolders,
    registerResourceResolver,
  }
}

export type Access = ReturnType<typeof createAccess>
