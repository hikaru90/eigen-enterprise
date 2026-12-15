import {
  BRAIN_ENSURABLE_KINDS,
  BRAIN_ENSURE_MAX_IDENTIFIERS,
  BRAIN_ENSURE_TEXT_MAX,
  BrainEntityConflictError,
  type BrainEnsurableKind,
  type BrainEnsuredEntity,
  type BrainEntityConflictHolder,
  type BrainEntityEnsure,
  type BrainEntityIdentifier,
} from '../../../../../contracts/sdk/official/brain-intake'
import { normalizeIdentifier, type AttachOptions } from './identifiers'
import { BRAIN_IDENTIFIER_ENTITY_KIND, isBrainIdentifierKind, normalizeEntityKey, type BrainIdentifierKind } from './kinds'
import { resolveMember, type GraphEntity, type ResolverDeps, type ResolverStore } from './resolve'

/**
 * `brainEntitiesOf(ctx).ensure` (CRM, coreApi 1.6.0): the entity a module's identifiers key — found,
 * or created keyed by them — on the brain's own creation path (resolve.ts / store.ts: a member by
 * their address first, `createEntity` idempotent on (kind, key), identifiers claimed one entity each).
 * Structure only, no model but the label's embedding (as every new entity gets):
 *
 *  1. The input is checked and normalised: a person takes addresses, an organisation domains, a deal
 *     none (its `ref` keys it). Identifiers are sorted, so concurrent ensures lock them in one order.
 *  2. A person's address that is a member's sign-in address is that member's entity (created on first
 *     sight, resolveMember).
 *  3. The identifiers' holders: two or more different entities → BrainEntityConflictError, nothing
 *     changes. One → that entity. None → the entity of the structural key (`email:<address>` /
 *     `domain:<domain>` of the first identifier, `module:<id>:<ref>` for a deal), created when missing
 *     with the label as its alias.
 *  4. In one transaction, the identifiers it does not hold yet are claimed for it (`module:<id>`,
 *     `addedBy`). One taken meanwhile by another entity (a concurrent ensure or compile) rolls the
 *     whole attempt back and it runs again from 3 — which then finds that holder (or the conflict).
 */

export type EnsureStore = Pick<
  ResolverStore,
  'memberByEmail' | 'memberById' | 'entityOfMember' | 'entityByKey' | 'entityByIdentifier' | 'createEntity' | 'addAlias' | 'claimIdentifier' | 'log'
> & {
  /** Keys the entity by the identifier unless another entity holds it (then that one is the holder; nothing moves). */
  claim(entityId: string, kind: BrainIdentifierKind, value: string, opts: AttachOptions): Promise<{ holderId: string; attached: boolean }>
  /** Every identifier the entity holds (domains first, then addresses). */
  identifiersOf(entityId: string): Promise<BrainEntityIdentifier[]>
}

export type EnsureDeps = {
  /** Reads and the member's entity, outside the attempt's transaction. */
  store: EnsureStore
  /** Runs `fn` in one transaction, over a store on that transaction's handle. */
  transaction<T>(fn: (store: EnsureStore) => Promise<T>): Promise<T>
  /** A new entity's label vector (the gateway's entity embedding). */
  embed(label: string): Promise<number[]>
}

export type EnsureOptions = { moduleId: string; by: string | null }

/** Attempts before a race that keeps repeating is reported (each retry re-reads every holder). */
export const ENSURE_ATTEMPTS = 3

type Planned = {
  kind: BrainEnsurableKind
  label: string
  aliasKey: string
  identifiers: Array<{ kind: BrainIdentifierKind; value: string }>
  canonicalKey: string
}

/** Another entity claimed an identifier between this attempt's read and its claim. */
class EnsureRace extends Error {
  constructor() {
    super('An identifier was claimed by another entity while ensuring; the attempt is repeated.')
    this.name = 'EnsureRace'
  }
}

const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a')

/** Checks and normalises an ensure (throws a plain Error naming what is wrong). */
export function planEnsure(input: BrainEntityEnsure, moduleId: string): Planned {
  const kind = input.kind
  if (!(BRAIN_ENSURABLE_KINDS as readonly string[]).includes(kind))
    throw new Error(`A module ensures a ${BRAIN_ENSURABLE_KINDS.join(', ')}; not "${String(kind)}".`)
  const label = typeof input.label === 'string' ? input.label.trim() : ''
  if (label.length === 0 || label.length > BRAIN_ENSURE_TEXT_MAX) throw new Error(`An entity's label is 1–${BRAIN_ENSURE_TEXT_MAX} characters.`)
  const aliasKey = normalizeEntityKey(label)
  if (!Array.isArray(input.identifiers)) throw new Error('identifiers is a list (empty for a deal).')
  if (kind === 'deal') {
    if (input.identifiers.length > 0) throw new Error('No identifier keys a deal: give its `ref` (your own id of it) and no identifiers.')
    const ref = typeof input.ref === 'string' ? input.ref.trim() : ''
    if (ref.length === 0 || ref.length > BRAIN_ENSURE_TEXT_MAX) throw new Error(`A deal needs its \`ref\` (1–${BRAIN_ENSURE_TEXT_MAX} characters): your own id of it.`)
    return { kind, label, aliasKey, identifiers: [], canonicalKey: `module:${moduleId}:${ref}` }
  }
  if (input.ref !== undefined) throw new Error(`A ${kind} is keyed by its identifiers; \`ref\` is for a deal only.`)
  if (input.identifiers.length === 0) throw new Error(`A ${kind} needs at least one identifier (${kind === 'person' ? 'an email address' : 'a domain'}).`)
  if (input.identifiers.length > BRAIN_ENSURE_MAX_IDENTIFIERS) throw new Error(`At most ${BRAIN_ENSURE_MAX_IDENTIFIERS} identifiers per ensure.`)
  const seen = new Map<string, { kind: BrainIdentifierKind; value: string }>()
  for (const id of input.identifiers) {
    if (!id || typeof id.kind !== 'string' || !isBrainIdentifierKind(id.kind)) throw new Error(`An identifier is a domain or an email; not ${JSON.stringify(id?.kind)}.`)
    const takes = BRAIN_IDENTIFIER_ENTITY_KIND[id.kind]
    if (takes !== kind) throw new Error(`A ${id.kind} keys ${article(takes)} ${takes}, not ${article(kind)} ${kind}.`)
    const value = normalizeIdentifier(id.kind, String(id.value))
    seen.set(`${id.kind}:${value}`, { kind: id.kind, value })
  }
  const identifiers = [...seen.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.value.localeCompare(b.value))
  const first = identifiers[0]!
  return { kind, label, aliasKey, identifiers, canonicalKey: `${first.kind}:${first.value}` }
}

const noJudge: ResolverDeps['same'] = async () => {
  throw new Error('ensure resolves members by structure only; it never asks brain.entity_same')
}

async function attempt(deps: EnsureDeps, plan: Planned, opts: EnsureOptions): Promise<BrainEnsuredEntity> {
  const { store } = deps
  // A member's own address is their entity: make sure it exists (and holds the address) first.
  if (plan.kind === 'person') {
    for (const id of plan.identifiers) {
      const member = await store.memberByEmail(id.value)
      if (member) await resolveMember({ store: store as unknown as ResolverStore, embed: deps.embed, same: noJudge }, member, null)
    }
  }
  const holders: Array<BrainEntityConflictHolder & { entity: GraphEntity }> = []
  for (const id of plan.identifiers) {
    const entity = await store.entityByIdentifier(id.kind, id.value)
    if (entity) holders.push({ kind: id.kind, value: id.value, entityId: entity.id, label: entity.label, entity })
  }
  const distinct = [...new Set(holders.map((h) => h.entityId))]
  if (distinct.length > 1) throw new BrainEntityConflictError(holders.map(({ entity: _e, ...h }) => h))
  const held = holders[0]?.entity ?? null
  if (held && held.kind !== plan.kind) throw new Error(`The ${holders[0]!.kind} ${holders[0]!.value} keys ${held.kind} "${held.label}" (${held.id}), not a ${plan.kind}.`)
  // The label's vector only for an entity this attempt may create (a repeat finds it without a model call).
  const keyed = held ? null : await store.entityByKey(plan.kind, plan.canonicalKey)
  const embedding = held || keyed ? null : await deps.embed(plan.label)

  return deps.transaction(async (tx) => {
    let entity = held
    let method: 'identifier' | 'key' | 'new' = 'identifier'
    if (!entity) {
      const existing = await tx.entityByKey(plan.kind, plan.canonicalKey)
      if (existing) {
        entity = existing
        method = 'key'
      } else {
        const label = plan.label
        entity = await tx.createEntity({ kind: plan.kind, canonicalKey: plan.canonicalKey, label, embedding: embedding ?? (await deps.embed(label)), memberUserId: null })
        method = 'new'
      }
      if (entity.kind !== plan.kind) throw new Error(`Entity ${entity.id} is a ${entity.kind}, not a ${plan.kind}.`)
      // Its name finds it, as a mention's name finds the entity it created (resolveMention).
      if (method === 'new') await tx.addAlias(entity.id, plan.kind, plan.aliasKey, plan.label)
    }
    const source: AttachOptions = { source: `module:${opts.moduleId}`, addedBy: opts.by }
    for (const id of plan.identifiers) {
      if (holders.some((h) => h.kind === id.kind && h.value === id.value)) continue
      const claim = await tx.claim(entity.id, id.kind, id.value, source)
      if (claim.holderId !== entity.id) throw new EnsureRace()
    }
    await tx.log({ itemId: null, kind: plan.kind, mentionKey: plan.canonicalKey, entityId: entity.id, method, candidateIds: [], decisionIds: [] })
    return {
      id: entity.id,
      kind: plan.kind,
      label: entity.label,
      memberUserId: entity.memberUserId,
      identifiers: await tx.identifiersOf(entity.id),
    }
  })
}

/** The entity the identifiers key, found or created (see the file comment). */
export async function ensureEntity(deps: EnsureDeps, input: BrainEntityEnsure, opts: EnsureOptions): Promise<BrainEnsuredEntity> {
  const plan = planEnsure(input, opts.moduleId)
  for (let n = 1; ; n++) {
    try {
      return await attempt(deps, plan, opts)
    } catch (err) {
      if (!(err instanceof EnsureRace)) throw err
      if (n >= ENSURE_ATTEMPTS)
        throw new Error(`Ensuring "${plan.label}": its identifiers kept being claimed by other entities while it ran (${ENSURE_ATTEMPTS} attempts); nothing was changed. Try again.`, { cause: err })
    }
  }
}
