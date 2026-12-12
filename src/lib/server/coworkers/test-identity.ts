import { randomUUID } from 'node:crypto'
import { coworkerEmail } from '$lib/coworkers/handle'
import type { CoworkersDirectoryPort, CoworkerView } from '$lib/ports/coworkers'
import { dbCoworkerIdentityStore } from './identity-store'

/**
 * AI co-workers for the core's Postgres specs (test only). The co-workers module (hikaru90/ee-mod-coworkers,
 * modules.lock.json) makes a co-worker through the host's identity service; its rules (templates, the
 * model pool, cycles, the accountable human) are its own and specced in its repo (server/service.spec.ts).
 * The core's facts about a co-worker (a `user` row that never signs in, RLS by its own id, members,
 * seats, Memory) need only the identity the host stores: this writes it through the core's own store
 * (identity-store.ts), exactly the rows the module's create writes.
 */
export type TestCoworker = { id: string; name: string; slug: string; email: string; agentId: string }

export async function insertTestCoworker(o: {
  name: string
  slug: string
  createdBy: string
  title?: string
  reportsToUserId?: string | null
}): Promise<TestCoworker> {
  const id = randomUUID()
  const at = new Date()
  const email = coworkerEmail(o.slug, id)
  const reports = o.reportsToUserId ? [o.reportsToUserId] : []
  await dbCoworkerIdentityStore.insertCoworker({
    user: { id, name: o.name, email, image: null, avatarSha256: null, createdAt: at },
    profile: {
      userId: id,
      slug: o.slug,
      lens: 'test lens',
      modelId: 'deepseek/deepseek-chat',
      enabled: true,
      dailyCapUsd: 5,
      templateId: null,
      createdBy: o.createdBy,
      createdAt: at,
      updatedAt: at,
      removedAt: null,
      removedBy: null,
    },
    position: {
      userId: id,
      title: o.title ?? null,
      reportsToUserId: o.reportsToUserId ?? null,
      reportsToUserIds: reports,
      accountabilities: [],
      updatedAt: at,
      updatedBy: o.createdBy,
    },
  })
  // The module's agent id for a co-worker (coworkerAgentId in ee-mod-coworkers server/service.ts).
  return { id, name: o.name, slug: o.slug, email, agentId: `coworker-${id}` }
}

/**
 * Port `coworkers.directory` over the stored identity (test double of the module's port): what Memory
 * reads of a co-worker (on/off, removed, name). Fields the module derives (accountable humans, model
 * label) are not part of these specs.
 */
export function identityDirectory(): CoworkersDirectoryPort {
  return {
    async get(userId: string): Promise<CoworkerView> {
      const profile = (await dbCoworkerIdentityStore.listProfiles()).find((p) => p.userId === userId)
      const u = await dbCoworkerIdentityStore.coworkerUser(userId)
      if (!profile || !u) throw new Error(`identityDirectory: no AI co-worker ${userId}`)
      return {
        id: userId,
        name: u.name,
        slug: profile.slug,
        enabled: profile.enabled,
        removedAt: profile.removedAt ? profile.removedAt.toISOString() : null,
        agentId: `coworker-${userId}`,
      } as unknown as CoworkerView
    },
  }
}
