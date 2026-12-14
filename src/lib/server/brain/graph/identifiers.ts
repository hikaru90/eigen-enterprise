import type { GraphEntity } from './resolve'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { brainEntity, brainEntityIdentifier } from '$lib/server/db/company-graph.schema'
import type { AppDatabase } from '$lib/server/db/context'
import {
  isFreeMailDomain,
  normalizeEmailAddress,
  type BrainEntityIdentifier,
} from '../../../../../contracts/sdk/official/brain-intake'
import { normalizeDomain } from '../../../../../contracts/sdk/official/hostname'
import { BRAIN_IDENTIFIER_ENTITY_KIND, type BrainIdentifierKind } from './kinds'

/**
 * Entity identifiers (plan/phase-crm.md C0, CRM groundwork): an `organisation` keyed by its
 * registrable web domain, a `person` by an email address. Structure only — the normalisers are the
 * SDK's (brain-intake.ts / hostname.ts), the free-mail list is data. One identifier belongs to one
 * entity (unique kind + value); mergeEntities (store.ts) moves them to the survivor.
 *
 * Writes run on the admin handle (brainIntakeDb), reads on any handle the reader's RLS allows
 * (identifiers are visible to every member, like aliases).
 */

export type { BrainEntityIdentifier }

/** The stored form of an identifier. A domain becomes its registrable domain; a free-mail domain is refused. */
export function normalizeIdentifier(kind: BrainIdentifierKind, value: string): string {
  if (kind === 'email') return normalizeEmailAddress(value)
  const domain = normalizeDomain(value)
  if (isFreeMailDomain(domain))
    throw new Error(`${domain} is a free-mail domain: it never identifies an organisation.`)
  return domain
}

export class IdentifierTakenError extends Error {
  constructor(
    readonly kind: BrainIdentifierKind,
    readonly value: string,
    readonly holderId: string,
    holderLabel: string,
  ) {
    super(
      `${kind === 'domain' ? 'The domain' : 'The address'} ${value} already belongs to "${holderLabel}" (${holderId}). If both are one, merge them (brain.entity_merge); else remove it there first.`,
    )
    this.name = 'IdentifierTakenError'
  }
}

const entityCols = {
  id: brainEntity.id,
  kind: brainEntity.kind,
  canonicalKey: brainEntity.canonicalKey,
  label: brainEntity.label,
  memberUserId: brainEntity.memberUserId,
  mergedInto: brainEntity.mergedInto,
}

async function holderOf(db: AppDatabase, kind: BrainIdentifierKind, value: string) {
  const [row] = await db
    .select({ ...entityCols, identifierId: brainEntityIdentifier.id })
    .from(brainEntityIdentifier)
    .innerJoin(brainEntity, eq(brainEntity.id, brainEntityIdentifier.entityId))
    .where(and(eq(brainEntityIdentifier.kind, kind), eq(brainEntityIdentifier.value, value)))
    .limit(1)
  return row ?? null
}

/** The live entity this identifier keys (normalised first), or null. Throws on a malformed identifier. */
export async function resolveByIdentifier(
  db: AppDatabase,
  kind: BrainIdentifierKind,
  identifier: string,
): Promise<GraphEntity | null> {
  const value = kind === 'email' ? normalizeEmailAddress(identifier) : normalizeDomain(identifier)
  const row = await holderOf(db, kind, value)
  if (!row) return null
  const { identifierId: _i, mergedInto, ...entity } = row
  // mergeEntities moves identifiers in the merge's own transaction: one on a merged entity is a broken invariant.
  if (mergedInto) throw new Error(`The ${kind} ${value} sits on entity ${row.id}, which was merged into ${mergedInto}.`)
  return entity
}

export type AttachOptions = {
  /** `member`, `intake`, `person`, `module:<id>`. */
  source: string
  /** The person on whose word it was attached, if any. */
  addedBy: string | null
}

const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a')

const view = (r: typeof brainEntityIdentifier.$inferSelect): BrainEntityIdentifier => ({
  kind: r.kind,
  value: r.value,
  source: r.source,
  addedBy: r.addedBy,
  createdAt: r.createdAt.toISOString(),
})

/**
 * Keys `entityId` by the identifier. Idempotent when the entity holds it already; throws
 * (IdentifierTakenError) when another entity holds it, and on a merged-away entity, a kind that does
 * not take this identifier (a domain only on an organisation, an address only on a person) or a
 * free-mail domain.
 */
export async function attachIdentifier(
  db: AppDatabase,
  entityId: string,
  kind: BrainIdentifierKind,
  identifier: string,
  opts: AttachOptions,
): Promise<BrainEntityIdentifier> {
  const value = normalizeIdentifier(kind, identifier)
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const [entity] = await t.select(entityCols).from(brainEntity).where(eq(brainEntity.id, entityId)).limit(1)
    if (!entity) throw new Error(`No company-brain entity ${entityId}`)
    if (entity.mergedInto)
      throw new Error(`Entity ${entityId} was merged into ${entity.mergedInto}: add the ${kind} there.`)
    const takes = BRAIN_IDENTIFIER_ENTITY_KIND[kind]
    if (entity.kind !== takes)
      throw new Error(`A ${kind} keys ${article(takes)} ${takes}, and "${entity.label}" is ${article(entity.kind)} ${entity.kind}.`)
    const inserted = await t
      .insert(brainEntityIdentifier)
      .values({ entityId, kind, value, source: opts.source, addedBy: opts.addedBy })
      .onConflictDoNothing()
      .returning()
    if (inserted[0]) return view(inserted[0])
    const [held] = await t
      .select()
      .from(brainEntityIdentifier)
      .where(and(eq(brainEntityIdentifier.kind, kind), eq(brainEntityIdentifier.value, value)))
      .limit(1)
    if (!held) throw new Error(`The ${kind} ${value} could not be attached (it vanished while attaching); try again.`)
    if (held.entityId === entityId) return view(held)
    const [holder] = await t.select({ label: brainEntity.label }).from(brainEntity).where(eq(brainEntity.id, held.entityId)).limit(1)
    throw new IdentifierTakenError(kind, value, held.entityId, holder?.label ?? held.entityId)
  })
}

/**
 * The intake's attach (structured address hints, a member's own address): like attachIdentifier,
 * but an identifier another entity already holds stays where it is — the holder is returned, so the
 * caller can link that entity instead. Never throws for a taken identifier.
 */
export async function claimIdentifier(
  db: AppDatabase,
  entityId: string,
  kind: BrainIdentifierKind,
  identifier: string,
  opts: AttachOptions,
): Promise<{ holderId: string; attached: boolean }> {
  const value = normalizeIdentifier(kind, identifier)
  const inserted = await db
    .insert(brainEntityIdentifier)
    .values({ entityId, kind, value, source: opts.source, addedBy: opts.addedBy })
    .onConflictDoNothing()
    .returning({ entityId: brainEntityIdentifier.entityId })
  if (inserted[0]) return { holderId: entityId, attached: true }
  const held = await holderOf(db, kind, value)
  if (!held) throw new Error(`The ${kind} ${value} could not be claimed (it vanished while claiming); try again.`)
  return { holderId: held.id, attached: false }
}

/** Removes an identifier from an entity. Throws when the entity does not hold it. */
export async function detachIdentifier(
  db: AppDatabase,
  entityId: string,
  kind: BrainIdentifierKind,
  identifier: string,
): Promise<{ entityId: string; kind: BrainIdentifierKind; value: string }> {
  // A domain is looked up as stored (registrable); a free-mail domain was never stored, so it is simply not found.
  const value = kind === 'email' ? normalizeEmailAddress(identifier) : normalizeDomain(identifier)
  const gone = await db
    .delete(brainEntityIdentifier)
    .where(and(eq(brainEntityIdentifier.entityId, entityId), eq(brainEntityIdentifier.kind, kind), eq(brainEntityIdentifier.value, value)))
    .returning({ id: brainEntityIdentifier.id })
  if (gone.length === 0) throw new Error(`Entity ${entityId} has no ${kind} ${value}.`)
  return { entityId, kind, value }
}

/** The identifiers of these entities, by entity id (domains first, then addresses; each alphabetical). */
export async function identifiersOf(
  db: AppDatabase,
  entityIds: string[],
): Promise<Map<string, BrainEntityIdentifier[]>> {
  const out = new Map<string, BrainEntityIdentifier[]>()
  if (entityIds.length === 0) return out
  const rows = await db
    .select()
    .from(brainEntityIdentifier)
    .where(inArray(brainEntityIdentifier.entityId, entityIds))
    .orderBy(asc(brainEntityIdentifier.kind), asc(brainEntityIdentifier.value))
  for (const r of rows) {
    const list = out.get(r.entityId) ?? []
    list.push(view(r))
    out.set(r.entityId, list)
  }
  return out
}
