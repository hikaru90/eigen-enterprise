import type { BrainEntityKind, BrainResolutionMethod } from './kinds'
import { normalizeEntityKey } from './kinds'

/**
 * Entity resolution at company scope (plan/phase-brain-wiki.md W2 step 3, Appendix A):
 *
 *   member (user id / email: structure, no model) → normalised key → alias → embedding candidates
 *   → Jev `brain.entity_same` per near candidate → alias + log; all `different` → a new entity.
 *
 * Ported from EigenMesh's entity-resolution (key → alias → ANN → judge), with the judge a declared
 * Jev kind instead of a chat verdict. Every resolution is one brain_resolution_log row.
 */

export type GraphEntity = { id: string; kind: BrainEntityKind; canonicalKey: string; label: string; memberUserId: string | null }
export type Member = { userId: string; name: string; email: string }

export type ResolverStore = {
  memberById(userId: string): Promise<Member | null>
  memberByEmail(email: string): Promise<Member | null>
  /** The live entity (merged ones followed) for this member, or null. */
  entityOfMember(userId: string): Promise<GraphEntity | null>
  entityByKey(kind: BrainEntityKind, key: string): Promise<GraphEntity | null>
  entityByAlias(kind: BrainEntityKind, key: string): Promise<GraphEntity | null>
  /** Live entities of the kind nearest to the vector, within `maxDistance` (cosine), nearest first. */
  nearestEntities(kind: BrainEntityKind, embedding: number[], limit: number, maxDistance: number): Promise<GraphEntity[]>
  aliasesOf(entityId: string): Promise<string[]>
  createEntity(e: { kind: BrainEntityKind; canonicalKey: string; label: string; embedding: number[] | null; memberUserId: string | null }): Promise<GraphEntity>
  /** Adds the alias unless the key is taken (idempotent). */
  addAlias(entityId: string, kind: BrainEntityKind, aliasKey: string, label: string): Promise<void>
  log(row: { itemId: string | null; kind: BrainEntityKind; mentionKey: string; entityId: string; method: BrainResolutionMethod; candidateIds: string[]; decisionIds: string[] }): Promise<void>
}

export type SameAnswer = { choice: 'same' | 'different'; decisionId: string }

export type ResolverDeps = {
  store: ResolverStore
  /** The label's vector (gateway embedding call). */
  embed: (text: string) => Promise<number[]>
  /** Jev brain.entity_same for one candidate. */
  same: (mention: { name: string; kind: BrainEntityKind; context: string }, candidate: GraphEntity, aliases: string[]) => Promise<SameAnswer>
}

export const CANDIDATE_LIMIT = 3
/** Cosine distance under which an entity is a candidate worth asking Jev about. */
export const CANDIDATE_MAX_DISTANCE = 0.35

export type Mention = { name: string; kind: BrainEntityKind; email?: string; userId?: string }
export type Resolution = { entity: GraphEntity; method: BrainResolutionMethod }

/** The member's person entity, created on first sight (key `member:<id>`, alias = their name). */
export async function resolveMember(deps: ResolverDeps, member: Member, itemId: string | null): Promise<Resolution> {
  const { store } = deps
  let entity = await store.entityOfMember(member.userId)
  if (!entity) {
    entity = await store.createEntity({ kind: 'person', canonicalKey: `member:${member.userId}`, label: member.name, embedding: await deps.embed(member.name), memberUserId: member.userId })
  }
  await store.addAlias(entity.id, 'person', normalizeEntityKey(member.name), member.name)
  await store.addAlias(entity.id, 'person', normalizeEntityKey(member.email), member.email)
  await store.log({ itemId, kind: 'person', mentionKey: `member:${member.userId}`, entityId: entity.id, method: 'member', candidateIds: [], decisionIds: [] })
  return { entity, method: 'member' }
}

export async function resolveMention(deps: ResolverDeps, mention: Mention, ctx: { itemId: string | null; context: string }): Promise<Resolution> {
  const { store } = deps
  if (mention.kind === 'person') {
    const member = mention.userId ? await store.memberById(mention.userId) : mention.email ? await store.memberByEmail(mention.email) : null
    if (member) {
      const r = await resolveMember(deps, member, ctx.itemId)
      await store.addAlias(r.entity.id, 'person', normalizeEntityKey(mention.name), mention.name)
      return r
    }
  }
  const key = normalizeEntityKey(mention.name)
  const log = (entity: GraphEntity, method: BrainResolutionMethod, candidateIds: string[] = [], decisionIds: string[] = []) =>
    store.log({ itemId: ctx.itemId, kind: mention.kind, mentionKey: key, entityId: entity.id, method, candidateIds, decisionIds })

  const byKey = await store.entityByKey(mention.kind, key)
  if (byKey) {
    await log(byKey, 'key')
    return { entity: byKey, method: 'key' }
  }
  const byAlias = await store.entityByAlias(mention.kind, key)
  if (byAlias) {
    await log(byAlias, 'alias')
    return { entity: byAlias, method: 'alias' }
  }
  const embedding = await deps.embed(mention.name)
  const candidates = await store.nearestEntities(mention.kind, embedding, CANDIDATE_LIMIT, CANDIDATE_MAX_DISTANCE)
  const decisionIds: string[] = []
  for (const candidate of candidates) {
    const answer = await deps.same({ name: mention.name, kind: mention.kind, context: ctx.context }, candidate, await store.aliasesOf(candidate.id))
    decisionIds.push(answer.decisionId)
    if (answer.choice === 'same') {
      await store.addAlias(candidate.id, mention.kind, key, mention.name)
      await log(candidate, 'jev_same', candidates.map((c) => c.id), decisionIds)
      return { entity: candidate, method: 'jev_same' }
    }
  }
  const created = await store.createEntity({ kind: mention.kind, canonicalKey: key, label: mention.name, embedding, memberUserId: null })
  await log(created, 'new', candidates.map((c) => c.id), decisionIds)
  return { entity: created, method: 'new' }
}
