import { accessOf, accessResourcesOf, accessSubjectKey, directoryOf, type ModuleAccess, type ModuleAccessResources } from 'eigen-sdk/official'
import { driveContext } from './context'

/**
 * Drive's one seam onto the company access contract (the core's, through ctx.access and
 * ctx.accessResources; plan/phase-workspace.md §2). Drive codes against DriveAccessPort only.
 *
 * Rules (the contract's): owner and admins always manage, except inside a
 * participant-only folder (a DM's attachments: only its grants reach it); otherwise the
 * strongest grant via the user, any of their groups or the whole company, on
 * the item or any folder above it (Drive passes the chain, nearest parent
 * first). Fail closed on anything unknown.
 */

export type AccessLevel = 'view' | 'edit' | 'manage'
export type GrantSubject = { kind: 'user'; userId: string } | { kind: 'group'; groupId: string } | { kind: 'company' }
export type ResourceType = 'channel' | 'folder' | 'file'
export type Grant = { resourceType: ResourceType; resourceId: string; subject: GrantSubject; level: AccessLevel }

/** A Drive item plus the folders above it, nearest first. */
export type DriveResourceRef = { resourceType: 'folder' | 'file'; resourceId: string; folderChain: readonly string[] }

export type ShareTargets = {
  people: Array<{ id: string; name: string; email: string }>
  groups: Array<{ id: string; name: string }>
}

export type DriveAccessPort = {
  canAccess(userId: string, ref: DriveResourceRef, level: AccessLevel): Promise<boolean>
  /**
   * The strongest level the user holds on each item (keyed `type:id`; absent
   * = none): for each exactly what canAccess decides with that chain, read
   * once for all of them (a listing is a few reads, not a few per item).
   */
  levels(userId: string, refs: readonly DriveResourceRef[]): Promise<Map<string, AccessLevel>>
  /**
   * The folders and files a grant names the user on (directly, via a group or
   * the whole company); `everything` for the owner and admins, who hold manage on all.
   */
  grantedItems(userId: string): Promise<{ everything: boolean; items: Array<{ resourceType: 'folder' | 'file'; resourceId: string }> }>
  /** Grants set directly on this resource (not inherited ones). Drive has already checked manage. */
  listGrants(resourceType: 'folder' | 'file', resourceId: string): Promise<Grant[]>
  /** Grants set directly on any of these resources, in one read. Drive has already checked manage. */
  listGrantsOn(resources: ReadonlyArray<{ resourceType: 'folder' | 'file'; resourceId: string }>): Promise<Grant[]>
  /** The first grants of an item its creator just made (a member creating a folder becomes its manager). */
  initializeGrants(creatorId: string, resourceType: 'folder' | 'file', resourceId: string, grants: Grant[]): Promise<void>
  /** Replaces the resource's direct grants (validated + audited; the contract checks the actor holds manage). */
  setGrants(actorId: string, resourceType: 'folder' | 'file', resourceId: string, grants: Grant[], folderChain: readonly string[]): Promise<void>
  /**
   * Which of these folder ids are participant-only (a direct message's attachment folder):
   * only their grants reach what is inside, not the owner/admin override, and not Drive's
   * agent override either (see service.ts rightsEach).
   */
  participantOnlyFolders(folderIds: readonly string[]): Promise<Set<string>>
  /** Who a Share dialog can name: company members and groups. */
  shareTargets(): Promise<ShareTargets>
  /** Drop every grant on a resource about to be deleted forever (call while it still exists). */
  dropResource(actorId: string, resourceType: 'folder' | 'file', resourceId: string, folderChain: readonly string[]): Promise<void>
  /**
   * The system writer's grants (source folders, plan/github-drive.md §5): no
   * member acts, so the manage check is skipped; the change is audited with
   * `principalId` (the source id). Replaces the item's direct grants; only
   * the whole-company subject is accepted (a sync never names people).
   */
  systemGrants(principalId: string, resourceType: 'folder' | 'file', resourceId: string, grants: Grant[]): Promise<void>
  /**
   * The system writer drops every direct grant on many items it is about to
   * delete (a source prefix): one batched lookup, then a cleared and audited
   * grant set (as `principalId`) for each item that had any.
   */
  dropSystemGrants(principalId: string, resources: ReadonlyArray<{ resourceType: 'folder' | 'file'; resourceId: string }>): Promise<void>
}

/** Resources per batched grant lookup (the contract store ORs one (type, id) pair per resource). */
const GRANT_LOOKUP_CHUNK = 1_000

/** systemGrants accepts the whole company only: a source never decides about people or groups. */
export function assertCompanyOnly(grants: readonly Grant[]): void {
  for (const g of grants) if (g.subject.kind !== 'company') throw new Error(`drive system grants name the whole company only, got a ${g.subject.kind} grant`)
}

export const LEVEL_RANK: Record<AccessLevel, number> = { view: 1, edit: 2, manage: 3 }

export function levelCovers(have: AccessLevel, need: AccessLevel): boolean {
  return LEVEL_RANK[have] >= LEVEL_RANK[need]
}

export type ContractDeps = {
  access: Pick<ModuleAccess, 'canAccess' | 'setGrants' | 'initializeGrants'> &
    Pick<ModuleAccessResources, 'effectiveLevels' | 'grantedResources' | 'participantOnlyFolders'>
  store: { grantsOn(targets: ReadonlyArray<{ resourceType: ResourceType; resourceId: string }>): Promise<Grant[]> } & Pick<ModuleAccessResources, 'replaceGrants'>
  shareTargets: () => Promise<ShareTargets>
  /** Where systemGrants are recorded (the contract's own audit: kernel_events). */
  audit: ModuleAccessResources['audit']
}

const inputs = (grants: Grant[]) => grants.map((g) => ({ subject: g.subject, level: g.level }))

/** The port over the real access module: Drive passes the folder chain (nearest parent first); the contract decides. */
export function contractDriveAccess(deps: ContractDeps): DriveAccessPort {
  const direct = (type: 'folder' | 'file', id: string) => deps.store.grantsOn([{ resourceType: type, resourceId: id }])
  const keys = (gs: Grant[]) => gs.map((g) => ({ subject: accessSubjectKey(g.subject), level: g.level }))
  return {
    canAccess: (userId, ref, level) => deps.access.canAccess(userId, ref.resourceType, ref.resourceId, level, { ancestors: ref.folderChain }),
    levels: (userId, refs) => deps.access.effectiveLevels(userId, refs.map((r) => ({ resourceType: r.resourceType, resourceId: r.resourceId, ancestors: r.folderChain }))),
    async grantedItems(userId) {
      const { everything, resources } = await deps.access.grantedResources(userId, ['folder', 'file'])
      const items: Array<{ resourceType: 'folder' | 'file'; resourceId: string }> = []
      for (const r of resources) {
        if (r.resourceType === 'channel') throw new Error(`drive grant lookup returned a channel grant for ${r.resourceId}`)
        items.push({ resourceType: r.resourceType, resourceId: r.resourceId })
      }
      return { everything, items }
    },
    listGrants: direct,
    // The contract store reads many resources in IN (…) chunks of its own.
    listGrantsOn: (resources) => deps.store.grantsOn(resources),
    async initializeGrants(creatorId, type, id, grants) {
      await deps.access.initializeGrants(creatorId, type, id, inputs(grants))
    },
    async setGrants(actorId, type, id, grants, folderChain) {
      await deps.access.setGrants(actorId, type, id, inputs(grants), { ancestors: folderChain })
    },
    participantOnlyFolders: (ids) => deps.access.participantOnlyFolders(ids),
    shareTargets: deps.shareTargets,
    async dropResource(actorId, type, id, folderChain) {
      if ((await direct(type, id)).length === 0) return
      await deps.access.setGrants(actorId, type, id, [], { ancestors: folderChain })
    },
    async systemGrants(principalId, type, id, grants) {
      assertCompanyOnly(grants)
      const before = await direct(type, id)
      await deps.store.replaceGrants(type, id, grants, principalId)
      await deps.audit({ type: 'access.grants_set', principalId, payload: { resourceType: type, resourceId: id, before: keys(before), after: keys(grants) } })
    },
    async dropSystemGrants(principalId, resources) {
      const found: Grant[] = []
      for (let i = 0; i < resources.length; i += GRANT_LOOKUP_CHUNK) found.push(...(await deps.store.grantsOn(resources.slice(i, i + GRANT_LOOKUP_CHUNK))))
      const byResource = new Map<string, { type: 'folder' | 'file'; id: string; before: Grant[] }>()
      for (const g of found) {
        if (g.resourceType === 'channel') throw new Error(`drive grant lookup returned a channel grant for ${g.resourceId}`)
        const key = `${g.resourceType}:${g.resourceId}`
        const entry = byResource.get(key) ?? { type: g.resourceType, id: g.resourceId, before: [] }
        entry.before.push(g)
        byResource.set(key, entry)
      }
      for (const { type, id, before } of byResource.values()) {
        await deps.store.replaceGrants(type, id, [], principalId)
        await deps.audit({ type: 'access.grants_set', principalId, payload: { resourceType: type, resourceId: id, before: keys(before), after: [] } })
      }
    },
  }
}

let registered = false

/** The live port: the core's access contract (ctx.access, ctx.accessResources), members and groups; registers Drive's resolvers once. */
export async function liveDriveAccess(): Promise<DriveAccessPort> {
  const { dbDriveStore } = await import('./db-store')
  const ctx = driveContext()
  const access = accessOf(ctx)
  const resources = accessResourcesOf(ctx)
  const resolvers = {
    folder: async (id: string) => (await dbDriveStore.getFolder(id)) !== null,
    file: async (id: string) => (await dbDriveStore.getFile(id)) !== null,
  }
  // The batch resolvers let a listing check that its items exist in one read (effectiveLevels).
  const many = {
    folder: async (ids: readonly string[]) => new Set((await dbDriveStore.getFolders([...ids])).map((f) => f.id)),
    file: async (ids: readonly string[]) => new Set((await dbDriveStore.getFiles([...ids])).map((f) => f.id)),
  }
  if (!registered) {
    await access.registerResourceResolver('folder', resolvers.folder, many.folder)
    await access.registerResourceResolver('file', resolvers.file, many.file)
    registered = true
  }
  return contractDriveAccess({
    access: { canAccess: access.canAccess, setGrants: access.setGrants, initializeGrants: access.initializeGrants, ...resources },
    store: { grantsOn: async (targets) => (await access.grantsOn(targets)) as Grant[], replaceGrants: resources.replaceGrants },
    audit: resources.audit,
    shareTargets: async () => {
      const directory = directoryOf(ctx)
      const [members, groups] = await Promise.all([directory.members(), directory.groups()])
      return { people: members.map((m) => ({ id: m.id, name: m.name, email: m.email })), groups: groups.map((g) => ({ id: g.id, name: g.name })) }
    },
  })
}
