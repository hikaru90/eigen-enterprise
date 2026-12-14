import type { BrainAudience } from './types'
import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { brainIntakePass, brainItem, brainItemConsumerState } from '$lib/server/db/brain-intake.schema'
import type { AppDatabase } from '$lib/server/db/context'
import { isSealed, openBrainValue, sealBrainValue } from './seal'
import {
  BRAIN_CONSUMERS,
  type BrainConsumer,
  type BrainFailedItem,
  type BrainIngestOutcome,
  type BrainIntakeStatusRow,
  type BrainItem,
  type BrainItemReport,
  type BrainMetaLevel,
  type BrainConsumerRate,
  type BrainPassRecord,
  type BrainPassStop,
  type BrainProcessResult,
  type BrainQueueItem,
} from './types'

/**
 * The intake's storage (plan/phase-brain-wiki.md W1) over brain_item + brain_item_consumer_state.
 * Every function takes the database handle: live it is the admin pool (./port.ts, past RLS — only
 * the kernel writes the intake); the pg specs pass a rolled-back transaction.
 */

/**
 * A transiently failed item (BrainProcessResult.retry) is retried by its compiler until it failed
 * this many times; then it waits for a new version. Any other failure ends the item's attempts at
 * once: it waits for a new version or brain.intake_retry.
 */
export const BRAIN_MAX_ATTEMPTS = 5

/**
 * A changed item waits this long without a further change before a compiler takes it (deletions go
 * at once): a document saved every few seconds while someone writes is compiled once, when the
 * writing settles, not once per save (owner, 2026-12-10: cut the brain's cost 10x).
 */
export const BRAIN_SETTLE_MS = 5 * 60 * 1000

type Row = typeof brainItem.$inferSelect

async function toQueueItem(db: AppDatabase, row: Row): Promise<BrainQueueItem> {
  return {
    id: row.id,
    sourceModule: row.sourceModule,
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    version: row.version,
    ownerUserId: row.ownerUserId,
    audience: row.audience,
    title: await openBrainValue(db, row, 'title', row.title),
    text: await openBrainValue(db, row, 'text', row.text),
    occurredAt: row.occurredAt,
    ref: row.ref,
    ...(row.entityHints ? { entityHints: row.entityHints } : {}),
    deleted: row.deletedAt !== null,
    causeTraceId: row.causeTraceId ?? null,
  }
}

async function resetConsumers(db: AppDatabase, itemId: string): Promise<void> {
  await db
    .insert(brainItemConsumerState)
    .values(BRAIN_CONSUMERS.map((consumer) => ({ itemId, consumer, status: 'pending' as const })))
    .onConflictDoUpdate({
      target: [brainItemConsumerState.itemId, brainItemConsumerState.consumer],
      set: { status: 'pending', error: null, attempts: 0, updatedAt: sql`now()`, claimedUntil: null },
    })
}

/** The stored content of an item: title and text sealed at rest (./seal.ts). */
async function contentOf(db: AppDatabase, item: BrainItem) {
  return {
    version: item.version,
    ownerUserId: item.ownerUserId,
    audience: item.audience,
    title: await sealBrainValue(db, item, 'title', item.title),
    text: await sealBrainValue(db, item, 'text', item.text),
    occurredAt: item.occurredAt,
    ref: item.ref,
    entityHints: item.entityHints ?? null,
  }
}

/**
 * Applies one (already validated) report, idempotent per source version: the same version again is
 * `unchanged`, an older one `stale`. A change or a deletion puts the item back on every compiler's
 * queue. A deletion empties the stored title and text (a narrowed dial must not linger) and keeps
 * the row as a tombstone so the compilers learn of it; a later upsert with a higher version revives it.
 *
 * `causeTraceId` is the trace the change came from (a chat reply's; null = none, e.g. a reconcile
 * tick): every change that requeues the item records it, so the latest change wins — the compile
 * that follows is that change's work. Unchanged and stale reports leave it as it is.
 */
export async function ingestReport(db: AppDatabase, report: BrainItemReport, causeTraceId: string | null = null): Promise<BrainIngestOutcome> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as AppDatabase
    const key = report.op === 'upsert' ? report.item : report.key
    const version = report.op === 'upsert' ? report.item.version : report.version

    if (report.op === 'upsert') {
      const inserted = await t
        .insert(brainItem)
        .values({ sourceModule: key.sourceModule, sourceKind: key.sourceKind, sourceId: key.sourceId, ...(await contentOf(t, report.item)), causeTraceId })
        .onConflictDoNothing({ target: [brainItem.sourceModule, brainItem.sourceKind, brainItem.sourceId] })
        .returning({ id: brainItem.id })
      if (inserted[0]) {
        await resetConsumers(t, inserted[0].id)
        return 'inserted'
      }
    }

    const [current] = await t
      .select({ id: brainItem.id, version: brainItem.version, deletedAt: brainItem.deletedAt })
      .from(brainItem)
      .where(
        and(
          eq(brainItem.sourceModule, key.sourceModule),
          eq(brainItem.sourceKind, key.sourceKind),
          eq(brainItem.sourceId, key.sourceId),
        ),
      )
      .for('update')
      .limit(1)
    // A delete of an item the brain never took in: nothing to remove.
    if (!current) return 'unchanged'

    if (report.op === 'delete') {
      if (version < current.version) return 'stale'
      if (current.deletedAt) return 'unchanged'
      await t
        .update(brainItem)
        .set({ version, deletedAt: sql`now()`, title: '', text: '', entityHints: null, causeTraceId, updatedAt: sql`now()` })
        .where(eq(brainItem.id, current.id))
      await resetConsumers(t, current.id)
      return 'deleted'
    }

    if (version < current.version) return 'stale'
    // Same version: nothing new (and a deletion at this version stands).
    if (version === current.version) return current.deletedAt ? 'stale' : 'unchanged'
    await t
      .update(brainItem)
      .set({ ...(await contentOf(t, report.item)), deletedAt: null, causeTraceId, updatedAt: sql`now()` })
      .where(eq(brainItem.id, current.id))
    await resetConsumers(t, current.id)
    return 'updated'
  })
}

/**
 * The next items `consumer` has to (re)build or remove, oldest change first: pending ones and failed
 * ones still under BRAIN_MAX_ATTEMPTS. Each carries its current version for markProcessed.
 */
export async function nextItemsFor(db: AppDatabase, consumer: BrainConsumer, limit: number): Promise<BrainQueueItem[]> {
  const rows = await db
    .select({ item: brainItem })
    .from(brainItemConsumerState)
    .innerJoin(brainItem, eq(brainItem.id, brainItemConsumerState.itemId))
    .where(
      and(
        eq(brainItemConsumerState.consumer, consumer),
        or(
          eq(brainItemConsumerState.status, 'pending'),
          and(eq(brainItemConsumerState.status, 'failed'), lt(brainItemConsumerState.attempts, BRAIN_MAX_ATTEMPTS)),
        ),
      ),
    )
    .orderBy(asc(brainItemConsumerState.updatedAt), asc(brainItem.id))
    .limit(Math.max(1, Math.min(limit, 500)))
  return Promise.all(rows.map((r) => toQueueItem(db, r.item)))
}

/** How long a claimed item stays a worker's before another pass may take it (a crashed pass frees its items then). */
export const BRAIN_CLAIM_LEASE_MS = 15 * 60 * 1000

/**
 * Claims up to `limit` of the items nextItemsFor would return for `consumer`, for `leaseMs`: in one
 * statement, the rows are picked FOR UPDATE SKIP LOCKED among those with no live lease and get one,
 * so two passes at once (two processes during a blue/green switch, or a pass that outlived its
 * lane) never take the same item. The statement holds its connection only for itself; the lease
 * outlives it. markProcessed and releaseClaims end a claim.
 */
export async function claimItemsFor(
  db: AppDatabase,
  consumer: BrainConsumer,
  limit: number,
  leaseMs: number = BRAIN_CLAIM_LEASE_MS,
  /**
   * `onlyKnown`: only items the brain already holds, and deletions (the plan's memory limit is reached).
   * `settleMs`: a live item is taken only once it went this long unchanged (BRAIN_SETTLE_MS); 0 in specs.
   */
  opts: { onlyKnown?: boolean; settleMs?: number } = {},
): Promise<BrainQueueItem[]> {
  const n = Math.max(1, Math.min(limit, 500))
  const s = brainItemConsumerState
  const claimed = (await db.execute(sql`
    update ${s} set claimed_until = clock_timestamp() + make_interval(secs => ${leaseMs / 1000})
    where (${s.itemId}, ${s.consumer}) in (
      select c.item_id, c.consumer from brain_item_consumer_state c
      where c.consumer = ${consumer}
        and (c.status = 'pending' or (c.status = 'failed' and c.attempts < ${BRAIN_MAX_ATTEMPTS}))
        and (c.claimed_until is null or c.claimed_until < clock_timestamp())
        and (
          c.updated_at < clock_timestamp() - make_interval(secs => ${(opts.settleMs ?? BRAIN_SETTLE_MS) / 1000})
          or exists (select 1 from brain_item d where d.id = c.item_id and d.deleted_at is not null)
        )
        ${opts.onlyKnown ? sql`and (exists (select 1 from brain_content b where b.item_id = c.item_id) or exists (select 1 from brain_item i where i.id = c.item_id and i.deleted_at is not null))` : sql``}
      order by c.updated_at asc, c.item_id asc
      limit ${n}
      for update skip locked
    )
    returning ${s.itemId} as item_id
  `)) as unknown as { item_id: string }[]
  const ids = claimed.map((r) => r.item_id)
  if (ids.length === 0) return []
  const rows = await db
    .select({ item: brainItem, updatedAt: brainItemConsumerState.updatedAt })
    .from(brainItemConsumerState)
    .innerJoin(brainItem, eq(brainItem.id, brainItemConsumerState.itemId))
    .where(and(eq(brainItemConsumerState.consumer, consumer), inArray(brainItemConsumerState.itemId, ids)))
    .orderBy(asc(brainItemConsumerState.updatedAt), asc(brainItem.id))
  return Promise.all(rows.map((r) => toQueueItem(db, r.item)))
}

/** Hands claimed items back unprocessed (a pass stopped early): queued as before, attempts untouched. */
export async function releaseClaims(db: AppDatabase, consumer: BrainConsumer, itemIds: readonly string[]): Promise<void> {
  if (itemIds.length === 0) return
  await db
    .update(brainItemConsumerState)
    .set({ claimedUntil: null })
    .where(and(eq(brainItemConsumerState.consumer, consumer), inArray(brainItemConsumerState.itemId, [...itemIds])))
}

/** Records one finished compiler pass (brain.intake_status reports the pace from these). */
export async function recordPass(db: AppDatabase, pass: BrainPassRecord): Promise<void> {
  await db.insert(brainIntakePass).values(pass)
}

/** How many recent passes per compiler the pace covers. */
export const BRAIN_RATE_PASSES = 20

/** Each compiler's pace over its last BRAIN_RATE_PASSES passes; passes that claimed nothing are left out. */
export async function consumerRates(db: AppDatabase): Promise<BrainConsumerRate[]> {
  const out: BrainConsumerRate[] = []
  for (const consumer of BRAIN_CONSUMERS) {
    const rows = await db
      .select()
      .from(brainIntakePass)
      .where(and(eq(brainIntakePass.consumer, consumer), sql`${brainIntakePass.claimed} > 0`))
      .orderBy(desc(brainIntakePass.finishedAt))
      .limit(BRAIN_RATE_PASSES)
    out.push(rateOf(consumer, rows))
  }
  return out
}

export function rateOf(consumer: BrainConsumer, recentFirst: readonly Omit<BrainPassRecord, 'consumer'>[]): BrainConsumerRate {
  const last = recentFirst[0]
  if (!last) return { consumer, passes: 0, itemsPerPass: 0, itemsPerMinute: 0, concurrency: null, lastPassAt: null, lastStoppedBy: null, lastReleased: 0 }
  const done = recentFirst.reduce((n, p) => n + p.processed + p.failed, 0)
  const ms = recentFirst.reduce((n, p) => n + Math.max(0, p.finishedAt.getTime() - p.startedAt.getTime()), 0)
  const round = (x: number) => Math.round(x * 10) / 10
  return {
    consumer,
    passes: recentFirst.length,
    itemsPerPass: round(done / recentFirst.length),
    itemsPerMinute: ms > 0 ? round(done / (ms / 60_000)) : 0,
    concurrency: last.concurrency,
    lastPassAt: last.finishedAt.toISOString(),
    lastStoppedBy: (last.stoppedBy ?? null) as BrainPassStop | null,
    lastReleased: last.released,
  }
}

/**
 * `consumer` finished (or failed) `itemId` at `version`. Returns false, and leaves the item queued,
 * when the item changed since it was read (its version is no longer `version`).
 */
export async function markProcessed(
  db: AppDatabase,
  consumer: BrainConsumer,
  itemId: string,
  version: number,
  result: BrainProcessResult,
): Promise<boolean> {
  const updated = await db
    .update(brainItemConsumerState)
    .set({
      ...(result.ok
        ? { status: 'processed' as const, processedVersion: version, error: null }
        : { status: 'failed' as const, error: result.error.slice(0, 2000) }),
      attempts: result.ok || result.retry ? sql`${brainItemConsumerState.attempts} + 1` : BRAIN_MAX_ATTEMPTS,
      updatedAt: sql`now()`,
      claimedUntil: null,
    })
    .where(
      and(
        eq(brainItemConsumerState.itemId, itemId),
        eq(brainItemConsumerState.consumer, consumer),
        sql`exists (select 1 from ${brainItem} where ${brainItem.id} = ${itemId} and ${brainItem.version} = ${version})`,
      ),
    )
    .returning({ itemId: brainItemConsumerState.itemId })
  return updated.length > 0
}

/** Counts per module and kind: live and deleted items, and each consumer's queue. */
export async function intakeStatus(db: AppDatabase): Promise<BrainIntakeStatusRow[]> {
  const items = await db
    .select({
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      items: sql<number>`count(*) filter (where ${brainItem.deletedAt} is null)::int`,
      deleted: sql<number>`count(*) filter (where ${brainItem.deletedAt} is not null)::int`,
    })
    .from(brainItem)
    .groupBy(brainItem.sourceModule, brainItem.sourceKind)
  const states = await db
    .select({
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      consumer: brainItemConsumerState.consumer,
      status: brainItemConsumerState.status,
      n: sql<number>`count(*)::int`,
    })
    .from(brainItemConsumerState)
    .innerJoin(brainItem, eq(brainItem.id, brainItemConsumerState.itemId))
    .groupBy(brainItem.sourceModule, brainItem.sourceKind, brainItemConsumerState.consumer, brainItemConsumerState.status)
  const rows = new Map<string, BrainIntakeStatusRow>()
  for (const r of items) {
    rows.set(`${r.sourceModule}/${r.sourceKind}`, {
      sourceModule: r.sourceModule,
      sourceKind: r.sourceKind,
      items: r.items,
      deleted: r.deleted,
      consumers: Object.fromEntries(
        BRAIN_CONSUMERS.map((c) => [c, { pending: 0, processed: 0, failed: 0 }]),
      ) as BrainIntakeStatusRow['consumers'],
    })
  }
  for (const s of states) {
    const row = rows.get(`${s.sourceModule}/${s.sourceKind}`)
    if (row && (BRAIN_CONSUMERS as readonly string[]).includes(s.consumer)) row.consumers[s.consumer][s.status] = s.n
  }
  return [...rows.values()].sort((a, b) => `${a.sourceModule}/${a.sourceKind}`.localeCompare(`${b.sourceModule}/${b.sourceKind}`))
}

/** Live company items whose current version has no `brain.meta_level` decision yet. */
export async function itemsAwaitingMetaLevel(db: AppDatabase, limit: number): Promise<BrainQueueItem[]> {
  const rows = await db
    .select()
    .from(brainItem)
    .where(
      and(
        isNull(brainItem.deletedAt),
        sql`${brainItem.audience}->>'kind' = 'company'`,
        or(isNull(brainItem.metaLevelVersion), lt(brainItem.metaLevelVersion, brainItem.version)),
      ),
    )
    .orderBy(asc(brainItem.updatedAt))
    .limit(Math.max(1, limit))
  return Promise.all(rows.map((row) => toQueueItem(db, row)))
}

/** Records the shadow meta level for one item version (ignored when the item moved on meanwhile). */
export async function recordMetaLevel(db: AppDatabase, itemId: string, version: number, level: BrainMetaLevel): Promise<void> {
  await db
    .update(brainItem)
    .set({ metaLevel: level, metaLevelVersion: version })
    .where(and(eq(brainItem.id, itemId), eq(brainItem.version, version)))
}

/** The live (not deleted) source ids of one module kind, with their versions (reconcilers diff against these). */
export async function liveSourceVersions(
  db: AppDatabase,
  sourceModule: string,
  sourceKind: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ sourceId: brainItem.sourceId, version: brainItem.version })
    .from(brainItem)
    .where(and(eq(brainItem.sourceModule, sourceModule), eq(brainItem.sourceKind, sourceKind), isNull(brainItem.deletedAt)))
  return new Map(rows.map((r) => [r.sourceId, r.version]))
}


/** What the intake holds of one source item, tombstones included (reconcilers diff against these, ./reconcile.ts). */
export type BrainSourceState = { version: number; deleted: boolean; audience: BrainAudience; ownerUserId: string | null }

/** Every source id of one module kind the intake holds, deleted ones included, with version, audience and owner. */
export async function sourceStates(db: AppDatabase, sourceModule: string, sourceKind: string): Promise<Map<string, BrainSourceState>> {
  const rows = await db
    .select({
      sourceId: brainItem.sourceId,
      version: brainItem.version,
      deletedAt: brainItem.deletedAt,
      audience: brainItem.audience,
      ownerUserId: brainItem.ownerUserId,
    })
    .from(brainItem)
    .where(and(eq(brainItem.sourceModule, sourceModule), eq(brainItem.sourceKind, sourceKind)))
  return new Map(
    rows.map((r) => [r.sourceId, { version: r.version, deleted: r.deletedAt !== null, audience: r.audience, ownerUserId: r.ownerUserId }]),
  )
}

/**
 * Seals the title and text of rows stored before the intake sealed at rest (W1a stored them plain).
 * Idempotent; runs on the intake tick. Returns how many rows it sealed.
 */
const SEALED_PREFIX = '{"v":1,"'

export async function sealPlainBrainItems(db: AppDatabase, batch = 200): Promise<number> {
  let sealed = 0
  for (;;) {
    const rows = await db
      .select({ id: brainItem.id, sourceModule: brainItem.sourceModule, sourceKind: brainItem.sourceKind, sourceId: brainItem.sourceId, title: brainItem.title, text: brainItem.text })
      .from(brainItem)
      .where(
        or(
          // A sealed envelope always starts with this (crypto/envelope.ts writes v first, then iv).
          and(sql`${brainItem.title} <> ''`, sql`left(${brainItem.title}, 8) <> ${SEALED_PREFIX}`),
          and(sql`${brainItem.text} <> ''`, sql`left(${brainItem.text}, 8) <> ${SEALED_PREFIX}`),
        ),
      )
      .limit(batch)
    for (const r of rows) {
      await db
        .update(brainItem)
        .set({
          title: isSealed(r.title) ? r.title : await sealBrainValue(db, r, 'title', r.title),
          text: isSealed(r.text) ? r.text : await sealBrainValue(db, r, 'text', r.text),
        })
        .where(eq(brainItem.id, r.id))
    }
    sealed += rows.length
    if (rows.length < batch) return sealed
  }
}

/** Items a compiler failed on, newest failure first (brain.intake_failures); one consumer or both. */
export async function failedItems(db: AppDatabase, opts: { consumer?: BrainConsumer; limit: number }): Promise<BrainFailedItem[]> {
  const rows = await db
    .select({
      consumer: brainItemConsumerState.consumer,
      sourceModule: brainItem.sourceModule,
      sourceKind: brainItem.sourceKind,
      sourceId: brainItem.sourceId,
      ref: brainItem.ref,
      version: brainItem.version,
      attempts: brainItemConsumerState.attempts,
      error: brainItemConsumerState.error,
      failedAt: brainItemConsumerState.updatedAt,
    })
    .from(brainItemConsumerState)
    .innerJoin(brainItem, eq(brainItem.id, brainItemConsumerState.itemId))
    .where(and(eq(brainItemConsumerState.status, 'failed'), opts.consumer ? eq(brainItemConsumerState.consumer, opts.consumer) : undefined))
    .orderBy(desc(brainItemConsumerState.updatedAt), asc(brainItem.id))
    .limit(Math.max(1, Math.min(opts.limit, 200)))
  return rows.map((r) => ({ ...r, retrying: r.attempts < BRAIN_MAX_ATTEMPTS, failedAt: r.failedAt.toISOString() }))
}

/**
 * Queues every failed item again with fresh attempts (brain.intake_retry): one consumer, or both.
 * An item that failed BRAIN_MAX_ATTEMPTS times is otherwise never tried again. Returns how many.
 */
export async function requeueFailed(db: AppDatabase, opts: { consumer?: BrainConsumer }): Promise<number> {
  const rows = await db
    .update(brainItemConsumerState)
    // A retry is not a change: back-dated past the settle window so the next pass takes it.
    .set({ status: 'pending', attempts: 0, error: null, claimedUntil: null, updatedAt: new Date(Date.now() - BRAIN_SETTLE_MS) })
    .where(and(eq(brainItemConsumerState.status, 'failed'), opts.consumer ? eq(brainItemConsumerState.consumer, opts.consumer) : undefined))
    .returning({ itemId: brainItemConsumerState.itemId })
  return rows.length
}
