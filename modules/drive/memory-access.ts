import { assertCompanyOnly, levelCovers, LEVEL_RANK, type AccessLevel, type DriveAccessPort, type DriveResourceRef, type Grant } from './access-port'

/**
 * In-memory DriveAccessPort for tests: the same rules as the access contract
 * (owner/admin always manage, strongest grant via user/group/company on the
 * resource or any folder above it, fail closed for unknown users).
 */
export type MemoryAccessOptions = {
  users: Record<string, { role: 'owner' | 'admin' | 'member'; name?: string; groups?: string[] }>
  groups?: Record<string, string>
  /** Participant-only folder ids (a DM's attachment folder): no owner/admin override inside. */
  participantOnly?: string[]
}

export function memoryDriveAccess(opts: MemoryAccessOptions): DriveAccessPort & { grants: Grant[]; participantOnly: Set<string> } {
  const grants: Grant[] = []
  const participantOnly = new Set(opts.participantOnly ?? [])
  const effective = (userId: string, type: string, id: string): AccessLevel | null => {
    const user = opts.users[userId]
    let best: AccessLevel | null = null
    for (const g of grants) {
      if (g.resourceType !== type || g.resourceId !== id) continue
      const hit =
        (g.subject.kind === 'user' && g.subject.userId === userId) ||
        (g.subject.kind === 'group' && (user?.groups ?? []).includes(g.subject.groupId)) ||
        g.subject.kind === 'company'
      if (hit && (!best || LEVEL_RANK[g.level] > LEVEL_RANK[best])) best = g.level
    }
    return best
  }
  const levelOn = (userId: string, ref: DriveResourceRef): AccessLevel | null => {
    const user = opts.users[userId]
    if (!user) return null
    const closed = (ref.resourceType === 'folder' && participantOnly.has(ref.resourceId)) || ref.folderChain.some((f) => participantOnly.has(f))
    if ((user.role === 'owner' || user.role === 'admin') && !closed) return 'manage'
    let best: AccessLevel | null = null
    for (const [t, id] of [[ref.resourceType, ref.resourceId], ...ref.folderChain.map((f) => ['folder', f])] as Array<[string, string]>) {
      const have = effective(userId, t, id)
      if (have && (!best || LEVEL_RANK[have] > LEVEL_RANK[best])) best = have
    }
    return best
  }
  return {
    grants,
    participantOnly,
    async participantOnlyFolders(ids) {
      return new Set(ids.filter((id) => participantOnly.has(id)))
    },
    async canAccess(userId, ref, level) {
      const have = levelOn(userId, ref)
      return have !== null && levelCovers(have, level)
    },
    async levels(userId, refs) {
      const out = new Map<string, AccessLevel>()
      for (const r of refs) {
        const have = levelOn(userId, r)
        if (have) out.set(`${r.resourceType}:${r.resourceId}`, have)
      }
      return out
    },
    async grantedItems(userId) {
      const user = opts.users[userId]
      if (!user) return { everything: false, items: [] }
      if (user.role === 'owner' || user.role === 'admin') return { everything: true, items: [] }
      const items = new Map<string, { resourceType: 'folder' | 'file'; resourceId: string }>()
      for (const g of grants)
        if (g.resourceType !== 'channel' && effective(userId, g.resourceType, g.resourceId)) items.set(`${g.resourceType}:${g.resourceId}`, { resourceType: g.resourceType, resourceId: g.resourceId })
      return { everything: false, items: [...items.values()] }
    },
    async listGrantsOn(resources) {
      const wanted = new Set(resources.map((r) => `${r.resourceType}:${r.resourceId}`))
      return grants.filter((g) => wanted.has(`${g.resourceType}:${g.resourceId}`))
    },
    async listGrants(type, id) {
      return grants.filter((g) => g.resourceType === type && g.resourceId === id)
    },
    async initializeGrants(_creator, type, id, next) {
      if (grants.some((g) => g.resourceType === type && g.resourceId === id)) throw new Error(`${type} ${id} already has grants`)
      grants.push(...next)
    },
    async setGrants(_actor, type, id, next) {
      for (let i = grants.length - 1; i >= 0; i--) if (grants[i]!.resourceType === type && grants[i]!.resourceId === id) grants.splice(i, 1)
      grants.push(...next)
    },
    async shareTargets() {
      return {
        people: Object.entries(opts.users).map(([id, u]) => ({ id, name: u.name ?? id, email: `${id}@test` })),
        groups: Object.entries(opts.groups ?? {}).map(([id, name]) => ({ id, name })),
      }
    },
    async dropResource(_actor, type, id) {
      for (let i = grants.length - 1; i >= 0; i--) if (grants[i]!.resourceType === type && grants[i]!.resourceId === id) grants.splice(i, 1)
    },
    async dropSystemGrants(_principal, resources) {
      const doomed = new Set(resources.map((r) => `${r.resourceType}:${r.resourceId}`))
      for (let i = grants.length - 1; i >= 0; i--) if (doomed.has(`${grants[i]!.resourceType}:${grants[i]!.resourceId}`)) grants.splice(i, 1)
    },
    async systemGrants(_principal, type, id, next) {
      assertCompanyOnly(next)
      for (let i = grants.length - 1; i >= 0; i--) if (grants[i]!.resourceType === type && grants[i]!.resourceId === id) grants.splice(i, 1)
      grants.push(...next)
    },
  }
}
