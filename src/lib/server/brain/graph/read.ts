import type { BrainActivityVerb, BrainEntityKind } from './kinds'
import { and, asc, desc, eq, ilike, inArray, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { brainActivity, brainContent, brainContentEntity, brainEntity, brainEntityAlias } from '$lib/server/db/company-graph.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { brainAccessCondition, type BrainReader } from './access'
import { liveEntity } from './store'

/**
 * The company graph's member reads (brain.entity_get, brain.entity_list). An entity is visible to
 * every member; what mentions it and what it did only through the reader's access keys.
 */

export type EntitySummary = { id: string; kind: BrainEntityKind; label: string; memberUserId: string | null; mentions: number }

export async function entityList(
  db: AppDatabase,
  reader: BrainReader,
  opts: { kind?: BrainEntityKind; labelContains?: string; limit: number },
): Promise<EntitySummary[]> {
  const mentions = sql<number>`(SELECT count(*)::int FROM ${brainContentEntity} WHERE ${brainContentEntity.entityId} = ${brainEntity.id} AND ${brainAccessCondition(brainContentEntity.accessKeys, reader)})`
  const rows = await db
    .select({ id: brainEntity.id, kind: brainEntity.kind, label: brainEntity.label, memberUserId: brainEntity.memberUserId, mentions })
    .from(brainEntity)
    .where(
      and(
        isNull(brainEntity.mergedInto),
        opts.kind ? eq(brainEntity.kind, opts.kind) : undefined,
        opts.labelContains ? ilike(brainEntity.label, `%${opts.labelContains.replace(/[\\%_]/g, (c) => `\\${c}`)}%`) : undefined,
      ),
    )
    .orderBy(desc(mentions), asc(brainEntity.label))
    .limit(opts.limit)
  return rows
}

export type EntityDetail = EntitySummary & {
  mergedFrom: string | null
  aliases: string[]
  activity: Array<{ actor: string; verb: BrainActivityVerb; object: string; at: string; sourceModule: string; sourceKind: string; sourceId: string; ref: string }>
  mentionedIn: Array<{ sourceModule: string; sourceKind: string; sourceId: string; ref: string; occurredAt: string }>
}

export const ENTITY_DETAIL_ROWS = 25

export async function entityGet(db: AppDatabase, reader: BrainReader, id: string): Promise<EntityDetail | null> {
  const [row] = await db
    .select({ id: brainEntity.id, kind: brainEntity.kind, canonicalKey: brainEntity.canonicalKey, label: brainEntity.label, memberUserId: brainEntity.memberUserId, mergedInto: brainEntity.mergedInto })
    .from(brainEntity)
    .where(eq(brainEntity.id, id))
    .limit(1)
  const entity = await liveEntity(db, row ?? null)
  if (!entity) return null
  const aliases = (await db.select({ label: brainEntityAlias.label }).from(brainEntityAlias).where(eq(brainEntityAlias.entityId, entity.id)).orderBy(asc(brainEntityAlias.label))).map((a) => a.label)
  const mentionedIn = await db
    .select({ sourceModule: brainContent.sourceModule, sourceKind: brainContent.sourceKind, sourceId: brainContent.sourceId, ref: brainContent.ref, occurredAt: brainContent.occurredAt })
    .from(brainContentEntity)
    .innerJoin(brainContent, eq(brainContent.id, brainContentEntity.contentId))
    .where(and(eq(brainContentEntity.entityId, entity.id), brainAccessCondition(brainContentEntity.accessKeys, reader), brainAccessCondition(brainContent.accessKeys, reader)))
    .orderBy(desc(brainContent.occurredAt))
    .limit(ENTITY_DETAIL_ROWS)
  const actor = alias(brainEntity, 'actor')
  const object = alias(brainEntity, 'object')
  const activity = await db
    .select({
      actor: actor.label,
      verb: brainActivity.verb,
      object: object.label,
      at: brainActivity.at,
      sourceModule: brainContent.sourceModule,
      sourceKind: brainContent.sourceKind,
      sourceId: brainContent.sourceId,
      ref: brainContent.ref,
    })
    .from(brainActivity)
    .innerJoin(actor, eq(actor.id, brainActivity.actorEntityId))
    .innerJoin(object, eq(object.id, brainActivity.objectEntityId))
    .innerJoin(brainContent, eq(brainContent.id, brainActivity.contentId))
    .where(
      and(
        sql`(${brainActivity.actorEntityId} = ${entity.id} OR ${brainActivity.objectEntityId} = ${entity.id})`,
        brainAccessCondition(brainActivity.accessKeys, reader),
        brainAccessCondition(brainContent.accessKeys, reader),
      ),
    )
    .orderBy(desc(brainActivity.at))
    .limit(ENTITY_DETAIL_ROWS)
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(brainContentEntity)
    .where(and(inArray(brainContentEntity.entityId, [entity.id]), brainAccessCondition(brainContentEntity.accessKeys, reader)))
  return {
    id: entity.id,
    kind: entity.kind,
    label: entity.label,
    memberUserId: entity.memberUserId,
    mentions: n,
    mergedFrom: entity.id === id ? null : id,
    aliases,
    mentionedIn: mentionedIn.map((m) => ({ ...m, occurredAt: m.occurredAt.toISOString() })),
    activity: activity.map((a) => ({ ...a, at: a.at.toISOString() })),
  }
}
