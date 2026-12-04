import type { BrainEntityKind, BrainResolutionMethod } from './kinds'
import { compatibleKinds, normalizeEntityKey } from './kinds'

/**
 * Entity resolution at company scope (plan/phase-brain-wiki.md W2 step 3, Appendix A):
 *
 *   member (user id / email: structure, no model) → normalised key → alias → embedding candidates
 *   (same and compatible kinds, kinds.ts; members for a person) → Jev `brain.entity_same` per candidate → a sure
 *   `same` (ENTITY_SAME_SURE) → alias + log; no sure `same` → a new entity.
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
  /** Members (human users) with no person entity yet. */
  membersWithoutEntity(): Promise<Member[]>
  /** Live member person entities nearest to the vector (no distance cap: the member list is small), nearest first. */
  nearestMemberEntities(embedding: number[], limit: number): Promise<GraphEntity[]>
  /** Live entities of these kinds nearest to the vector, within `maxDistance` (cosine), nearest first. */
  nearestEntities(kinds: BrainEntityKind[], embedding: number[], limit: number, maxDistance: number): Promise<GraphEntity[]>
  aliasesOf(entityId: string): Promise<string[]>
  createEntity(e: { kind: BrainEntityKind; canonicalKey: string; label: string; embedding: number[] | null; memberUserId: string | null }): Promise<GraphEntity>
  /** Adds the alias unless the key is taken (idempotent). */
  addAlias(entityId: string, kind: BrainEntityKind, aliasKey: string, label: string): Promise<void>
  log(row: { itemId: string | null; kind: BrainEntityKind; mentionKey: string; entityId: string; method: BrainResolutionMethod; candidateIds: string[]; decisionIds: string[] }): Promise<void>
}

/**
 * One `brain.entity_same` answer. `confidence` is Jev's when the answer is Jev's, null when a person
 * or the current judge gave it (taken as given).
 */
export type SameAnswer = { choice: 'same' | 'different'; confidence: number | null; decisionId: string }

/**
 * At or above this Jev confidence a `same` attaches the name to the candidate (alias + mention).
 * Below it the candidate is passed over: an unsure `same` once glued "Bengt", "Marion", "Martin Mai"
 * onto the owner's member entity (prod 2026-12-04). A name left new costs nothing — the background
 * dedupe (dedupe.ts) merges it later when it is sure, or asks; a wrong alias poisons every later mention.
 */
export const ENTITY_SAME_SURE = 0.9

const isSureSame = (a: SameAnswer) => a.choice === 'same' && (a.confidence === null || a.confidence >= ENTITY_SAME_SURE)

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

/** Creates the member's person entity (key `member:<id>`, aliases = name and email). */
async function createMemberEntity(deps: ResolverDeps, member: Member): Promise<GraphEntity> {
  // A member who has not set a name yet is known by their email until they do.
  const named = /[\p{L}\p{N}]/u.test(member.name)
  const label = named ? member.name : member.email
  const entity = await deps.store.createEntity({ kind: 'person', canonicalKey: `member:${member.userId}`, label, embedding: await deps.embed(label), memberUserId: member.userId })
  if (named) await deps.store.addAlias(entity.id, 'person', normalizeEntityKey(member.name), member.name)
  await deps.store.addAlias(entity.id, 'person', normalizeEntityKey(member.email), member.email)
  return entity
}

/** The member's person entity, created on first sight. */
export async function resolveMember(deps: ResolverDeps, member: Member, itemId: string | null): Promise<Resolution> {
  const { store } = deps
  const entity = (await store.entityOfMember(member.userId)) ?? (await createMemberEntity(deps, member))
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
  const near = await store.nearestEntities(compatibleKinds(mention.kind), embedding, CANDIDATE_LIMIT, CANDIDATE_MAX_DISTANCE)
  // A person named without an email ("Alex") may be a member ("Alex Bückner"): every member is a
  // candidate — nearest first — and Jev decides "same?". No name comparison in code.
  const members: GraphEntity[] = []
  if (mention.kind === 'person') {
    for (const m of await store.membersWithoutEntity()) await createMemberEntity(deps, m)
    members.push(...(await store.nearestMemberEntities(embedding, CANDIDATE_LIMIT)))
  }
  const candidates = [...members, ...near.filter((c) => !members.some((m) => m.id === c.id))]
  const decisionIds: string[] = []
  for (const candidate of candidates) {
    const answer = await deps.same({ name: mention.name, kind: mention.kind, context: ctx.context }, candidate, await store.aliasesOf(candidate.id))
    decisionIds.push(answer.decisionId)
    if (isSureSame(answer)) {
      // Filed under the mention's kind: the next "eigenEnterprise" read as an organisation finds the product by alias.
      await store.addAlias(candidate.id, mention.kind, key, mention.name)
      await log(candidate, 'jev_same', candidates.map((c) => c.id), decisionIds)
      return { entity: candidate, method: 'jev_same' }
    }
  }
  const created = await store.createEntity({ kind: mention.kind, canonicalKey: key, label: mention.name, embedding, memberUserId: null })
  await log(created, 'new', candidates.map((c) => c.id), decisionIds)
  return { entity: created, method: 'new' }
}
