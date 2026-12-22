import type { BrainActivityVerb } from './kinds'
import type { GraphEntity, Member, ResolverStore } from './resolve'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { BrainAudience } from '$lib/server/brain/intake/types'
import { brainItemConsumerState } from '$lib/server/db/brain-intake.schema'
import {
  brainActivity,
  brainContent,
  brainContentEntity,
  brainEntity,
  brainEntityAlias,
  brainEntityIdentifier,
  brainResolutionLog,
} from '$lib/server/db/company-graph.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { claimIdentifier } from './identifiers'
import { normalizeEntityKey } from './kinds'

/**
 * The company graph's Postgres side (the source of truth; age.ts projects it). Writes run on the
 * compiler's admin handle; member reads never come through here (search.ts / read.ts, with
 * brainAccessCondition).
 */

const entityCols = {
  id: brainEntity.id,
  kind: brainEntity.kind,
  canonicalKey: brainEntity.canonicalKey,
  label: brainEntity.label,
  memberUserId: brainEntity.memberUserId,
  mergedInto: brainEntity.mergedInto,
}

type EntityRow = GraphEntity & { mergedInto: string | null }

function vectorLiteral(v: number[]): string {
  if (v.length === 0 || v.some((x) => !Number.isFinite(x)))
    throw new Error('An embedding must be a non-empty vector of finite numbers.')
  return `[${v.join(',')}]`
}

async function entityById(db: AppDatabase, id: string): Promise<EntityRow | null> {
  const [row] = await db.select(entityCols).from(brainEntity).where(eq(brainEntity.id, id)).limit(1)
  return (row as EntityRow | undefined) ?? null
}

/** Follows merged_into to the entity that lives on. */
export async function liveEntity(
  db: AppDatabase,
  row: EntityRow | null,
): Promise<GraphEntity | null> {
  let cur = row
  for (let hops = 0; cur?.mergedInto; hops++) {
    if (hops > 8) throw new Error(`brain_entity ${row!.id}: merged_into chain too long`)
    cur = await entityById(db, cur.mergedInto)
  }
  if (!cur) return null
  const { mergedInto: _m, ...entity } = cur
  return entity
}

export function pgResolverStore(db: AppDatabase): ResolverStore {
  const member = async (where: ReturnType<typeof sql>): Promise<Member | null> => {
    const rows = await db.execute<{ id: string; name: string; email: string }>(
      sql`SELECT id, name, email FROM "user" WHERE kind = 'human' AND ${where} LIMIT 1`,
    )
    const r = (rows as unknown as Array<{ id: string; name: string; email: string }>)[0]
    return r ? { userId: r.id, name: r.name, email: r.email.toLowerCase() } : null
  }
  return {
    memberById: (userId) => member(sql`id = ${userId}`),
    memberByEmail: (email) => member(sql`lower(email) = ${email.toLowerCase()}`),
    entityOfMember: async (userId) => {
      const [row] = await db
        .select(entityCols)
        .from(brainEntity)
        .where(eq(brainEntity.memberUserId, userId))
        .limit(1)
      return liveEntity(db, (row as EntityRow | undefined) ?? null)
    },
    entityByKey: async (kind, key) => {
      const [row] = await db
        .select(entityCols)
        .from(brainEntity)
        .where(and(eq(brainEntity.kind, kind), eq(brainEntity.canonicalKey, key)))
        .limit(1)
      return liveEntity(db, (row as EntityRow | undefined) ?? null)
    },
    entityByAlias: async (kind, key) => {
      const [row] = await db
        .select(entityCols)
        .from(brainEntityAlias)
        .innerJoin(brainEntity, eq(brainEntity.id, brainEntityAlias.entityId))
        .where(and(eq(brainEntityAlias.kind, kind), eq(brainEntityAlias.aliasKey, key)))
        .limit(1)
      return liveEntity(db, (row as EntityRow | undefined) ?? null)
    },
    membersWithoutEntity: async () => {
      const rows = await db.execute<{ id: string; name: string; email: string }>(
        sql`SELECT u.id, u.name, u.email FROM "user" u WHERE u.kind = 'human' AND NOT EXISTS (SELECT 1 FROM ${brainEntity} e WHERE e.member_user_id = u.id) ORDER BY u.id`,
      )
      return (rows as unknown as Array<{ id: string; name: string; email: string }>).map((r) => ({
        userId: r.id,
        name: r.name,
        email: r.email.toLowerCase(),
      }))
    },
    nearestMemberEntities: async (embedding, limit) => {
      const v = vectorLiteral(embedding)
      const rows = await db
        .select(entityCols)
        .from(brainEntity)
        .where(
          and(
            eq(brainEntity.kind, 'person'),
            isNotNull(brainEntity.memberUserId),
            isNull(brainEntity.mergedInto),
            isNotNull(brainEntity.embedding),
          ),
        )
        .orderBy(sql`${brainEntity.embedding} <=> ${v}::vector`)
        .limit(limit)
      return rows.map(({ mergedInto: _m, ...e }) => e as GraphEntity)
    },
    nearestEntities: async (kinds, embedding, limit, maxDistance) => {
      const v = vectorLiteral(embedding)
      const rows = await db
        .select(entityCols)
        .from(brainEntity)
        .where(
          and(
            inArray(brainEntity.kind, kinds),
            isNull(brainEntity.mergedInto),
            sql`${brainEntity.embedding} <=> ${v}::vector <= ${maxDistance}`,
          ),
        )
        .orderBy(sql`${brainEntity.embedding} <=> ${v}::vector`)
        .limit(limit)
      return rows.map(({ mergedInto: _m, ...e }) => e as GraphEntity)
    },
    aliasesOf: async (entityId) =>
      (
        await db
          .select({ label: brainEntityAlias.label })
          .from(brainEntityAlias)
          .where(eq(brainEntityAlias.entityId, entityId))
      ).map((r) => r.label),
    createEntity: async (e) => {
      // Idempotent on (kind, key): a concurrent or repeated compile finds the same row.
      await db
        .insert(brainEntity)
        .values({
          kind: e.kind,
          canonicalKey: e.canonicalKey,
          label: e.label,
          embedding: e.embedding,
          memberUserId: e.memberUserId,
        })
        .onConflictDoNothing()
      const [row] = await db
        .select(entityCols)
        .from(brainEntity)
        .where(and(eq(brainEntity.kind, e.kind), eq(brainEntity.canonicalKey, e.canonicalKey)))
        .limit(1)
      const live = await liveEntity(db, (row as EntityRow | undefined) ?? null)
      if (!live) throw new Error(`brain_entity ${e.kind}/${e.canonicalKey} was not created`)
      return live
    },
    addAlias: async (entityId, kind, aliasKey, label) => {
      await db
        .insert(brainEntityAlias)
        .values({ entityId, kind, aliasKey, label })
        .onConflictDoNothing()
    },
    entityByIdentifier: async (kind, value) => {
      const [row] = await db
        .select(entityCols)
        .from(brainEntityIdentifier)
        .innerJoin(brainEntity, eq(brainEntity.id, brainEntityIdentifier.entityId))
        .where(and(eq(brainEntityIdentifier.kind, kind), eq(brainEntityIdentifier.value, value)))
        .limit(1)
      return liveEntity(db, (row as EntityRow | undefined) ?? null)
    },
    claimIdentifier: (entityId, kind, value, source) => claimIdentifier(db, entityId, kind, value, { source, addedBy: null }),
    log: async (row) => {
      await db.insert(brainResolutionLog).values(row)
    },
  }
}

// ─── content ─────────────────────────────────────────────────────────────────

export type ContentWrite = {
  itemId: string
  itemVersion: number
  sourceModule: string
  sourceKind: string
  sourceId: string
  ref: string
  ownerUserId: string | null
  audience: BrainAudience
  sealedText: string
  /** The plain text the tsvector is built from (never stored as text). */
  lexicalText: string
  embedding: number[]
  occurredAt: Date
  accessKeys: string[]
  mentions: string[]
  activity: Array<{ actorEntityId: string; verb: BrainActivityVerb; objectEntityId: string }>
}

/** The version of an item the graph holds, or null. */
export async function compiledVersion(db: AppDatabase, itemId: string): Promise<number | null> {
  const [row] = await db
    .select({ v: brainContent.itemVersion })
    .from(brainContent)
    .where(eq(brainContent.itemId, itemId))
    .limit(1)
  return row?.v ?? null
}

/** Writes one item's content row and replaces its mentions and activity (one transaction). */
export async function writeContent(db: AppDatabase, w: ContentWrite): Promise<string> {
  return db.transaction(async (tx) => {
    const values = {
      itemId: w.itemId,
      itemVersion: w.itemVersion,
      sourceModule: w.sourceModule,
      sourceKind: w.sourceKind,
      sourceId: w.sourceId,
      ref: w.ref,
      ownerUserId: w.ownerUserId,
      audience: w.audience,
      sealedText: w.sealedText,
      embedding: w.embedding,
      tsv: sql`to_tsvector('simple', ${w.lexicalText})`,
      occurredAt: w.occurredAt,
      accessKeys: w.accessKeys,
      updatedAt: new Date(),
    }
    const [row] = await tx
      .insert(brainContent)
      .values(values as unknown as typeof brainContent.$inferInsert)
      .onConflictDoUpdate({
        target: brainContent.itemId,
        set: values as unknown as Partial<typeof brainContent.$inferInsert>,
      })
      .returning({ id: brainContent.id })
    const contentId = row!.id
    await tx.delete(brainContentEntity).where(eq(brainContentEntity.contentId, contentId))
    await tx.delete(brainActivity).where(eq(brainActivity.contentId, contentId))
    const mentions = [...new Set(w.mentions)]
    if (mentions.length > 0)
      await tx
        .insert(brainContentEntity)
        .values(mentions.map((entityId) => ({ contentId, entityId, accessKeys: w.accessKeys })))
    if (w.activity.length > 0) {
      await tx
        .insert(brainActivity)
        .values(
          w.activity.map((a) => ({ ...a, contentId, at: w.occurredAt, accessKeys: w.accessKeys })),
        )
    }
    return contentId
  })
}

/** Removes everything built from an item (content; its mentions and activity cascade). Returns the content id, if any. */
export async function removeContent(db: AppDatabase, itemId: string): Promise<string | null> {
  const rows = await db
    .delete(brainContent)
    .where(eq(brainContent.itemId, itemId))
    .returning({ id: brainContent.id })
  return rows[0]?.id ?? null
}

// ─── merge ───────────────────────────────────────────────────────────────────

export type MergeResult = {
  from: string
  into: string
  movedMentions: number
  movedActivity: number
}

/**
 * Merges `fromId` into `intoId` (brain.entity_merge): aliases, identifiers (domains, addresses),
 * mentions and activity move over, `from` keeps its row with merged_into set (so its key and aliases
 * still resolve; its identifiers now sit on `into`, so they always key a live entity). Two members
 * never merge. The background dedupe (dedupe.ts) passes the Clef decision that merged them, so the
 * resolution log says why.
 */
export async function mergeEntities(
  db: AppDatabase,
  fromId: string,
  intoId: string,
  opts: { decisionIds?: string[] } = {},
): Promise<MergeResult> {
  if (fromId === intoId) throw new Error('An entity cannot be merged into itself.')
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const from = await entityById(t, fromId)
    const into = await entityById(t, intoId)
    if (!from || !into) throw new Error(`No such entity: ${!from ? fromId : intoId}`)
    if (from.mergedInto || into.mergedInto)
      throw new Error('An entity that was already merged cannot take part in another merge.')
    if (from.kind !== into.kind)
      throw new Error(`A ${from.kind} cannot be merged into a ${into.kind}.`)
    if (from.memberUserId && into.memberUserId)
      throw new Error('Two members are two people: they cannot be merged.')
    await tx.execute(sql`
      INSERT INTO brain_entity_alias (entity_id, kind, alias_key, label)
      SELECT ${intoId}, kind, alias_key, label FROM brain_entity_alias WHERE entity_id = ${fromId}
      ON CONFLICT (kind, alias_key) DO UPDATE SET entity_id = EXCLUDED.entity_id`)
    await tx
      .insert(brainEntityAlias)
      .values({
        entityId: intoId,
        kind: from.kind,
        aliasKey: normalizeEntityKey(from.label),
        label: from.label,
      })
      .onConflictDoUpdate({
        target: [brainEntityAlias.kind, brainEntityAlias.aliasKey],
        set: { entityId: intoId },
      })
    // Unique on (kind, value): `into` cannot hold one of `from`'s already, so they simply move.
    await tx.update(brainEntityIdentifier).set({ entityId: intoId }).where(eq(brainEntityIdentifier.entityId, fromId))
    const moved = await tx.execute<{ n: number }>(sql`
      WITH ins AS (
        INSERT INTO brain_content_entity (content_id, entity_id, access_keys)
        SELECT content_id, ${intoId}, access_keys FROM brain_content_entity WHERE entity_id = ${fromId}
        ON CONFLICT (content_id, entity_id) DO NOTHING RETURNING 1)
      SELECT count(*)::int AS n FROM ins`)
    await tx.delete(brainContentEntity).where(eq(brainContentEntity.entityId, fromId))
    const a1 = await tx
      .update(brainActivity)
      .set({ actorEntityId: intoId })
      .where(eq(brainActivity.actorEntityId, fromId))
      .returning({ id: brainActivity.id })
    const a2 = await tx
      .update(brainActivity)
      .set({ objectEntityId: intoId })
      .where(eq(brainActivity.objectEntityId, fromId))
      .returning({ id: brainActivity.id })
    const member = from.memberUserId
    await tx
      .update(brainEntity)
      .set({ mergedInto: intoId, memberUserId: null, updatedAt: new Date() })
      .where(eq(brainEntity.id, fromId))
    if (member)
      await tx
        .update(brainEntity)
        .set({ memberUserId: member, updatedAt: new Date() })
        .where(eq(brainEntity.id, intoId))
    await tx
      .insert(brainResolutionLog)
      .values({
        itemId: null,
        kind: from.kind,
        mentionKey: from.canonicalKey,
        entityId: intoId,
        method: 'merge',
        candidateIds: [fromId],
        decisionIds: opts.decisionIds ?? [],
      })
    const n = (moved as unknown as Array<{ n: number }>)[0]?.n ?? 0
    return { from: fromId, into: intoId, movedMentions: n, movedActivity: a1.length + a2.length }
  })
}

// ─── alias removal ───────────────────────────────────────────────────────────

export type AliasRemoval = {
  entityId: string
  alias: string
  /** Items that resolved to the entity through this name: their graph content is gone and they are queued again. */
  requeuedItems: number
  /** The content rows removed (the caller drops them from the AGE projection too). */
  removedContentIds: string[]
}

/**
 * Splits a name wrongly attached to an entity off again (brain.entity_alias_remove) — the inverse of a
 * wrong `same`: the alias row goes, and every item that resolved to this entity (or to one merged into
 * it) under that name loses its compiled content and is queued for the graph again, so it compiles
 * anew behind today's resolution (the name gets its own entity, or a sure match). The entity's own
 * name is not an alias and is refused.
 */
export async function removeEntityAlias(db: AppDatabase, entityId: string, alias: string): Promise<AliasRemoval> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const entity = await entityById(t, entityId)
    if (!entity) throw new Error(`No such entity: ${entityId}`)
    if (entity.mergedInto) throw new Error(`Entity ${entityId} was merged into ${entity.mergedInto}: remove the alias there.`)
    const key = normalizeEntityKey(alias)
    // A member's key is `member:<id>`: its name is the label.
    if (key === entity.canonicalKey || key === normalizeEntityKey(entity.label)) throw new Error(`"${alias}" is the entity's own name, not an alias.`)
    const gone = await tx
      .delete(brainEntityAlias)
      .where(and(eq(brainEntityAlias.entityId, entityId), eq(brainEntityAlias.aliasKey, key)))
      .returning({ id: brainEntityAlias.entityId })
    if (gone.length === 0) throw new Error(`Entity ${entityId} has no alias "${alias}".`)
    const items = (await tx.execute<{ item_id: string }>(sql`
      WITH RECURSIVE family(id) AS (
        SELECT ${entityId}::uuid
        UNION SELECT e.id FROM brain_entity e JOIN family f ON e.merged_into = f.id)
      SELECT DISTINCT r.item_id FROM brain_resolution_log r
      WHERE r.mention_key = ${key} AND r.item_id IS NOT NULL AND r.entity_id IN (SELECT id FROM family)`)) as unknown as Array<{ item_id: string }>
    const itemIds = items.map((r) => r.item_id)
    if (itemIds.length === 0) return { entityId, alias, requeuedItems: 0, removedContentIds: [] }
    const removed = await tx
      .delete(brainContent)
      .where(inArray(brainContent.itemId, itemIds))
      .returning({ id: brainContent.id })
    await tx
      .update(brainItemConsumerState)
      .set({ status: 'pending', processedVersion: null, attempts: 0, error: null, claimedUntil: null, updatedAt: new Date() })
      .where(and(eq(brainItemConsumerState.consumer, 'graph'), inArray(brainItemConsumerState.itemId, itemIds)))
    return { entityId, alias, requeuedItems: itemIds.length, removedContentIds: removed.map((r) => r.id) }
  })
}

export async function entitiesByIds(db: AppDatabase, ids: string[]): Promise<GraphEntity[]> {
  if (ids.length === 0) return []
  const rows = await db.select(entityCols).from(brainEntity).where(inArray(brainEntity.id, ids))
  return rows.map(({ mergedInto: _m, ...e }) => e as GraphEntity)
}
