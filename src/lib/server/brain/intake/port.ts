import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { AppDatabase } from '$lib/server/db/context'
import { currentBrainCause } from './cause'
import * as store from './store'
import {
  parseBrainItemReport,
  type BrainConsumer,
  type BrainConsumerRate,
  type BrainPassRecord,
  type BrainFailedItem,
  type BrainIngestOutcome,
  type BrainIntakeStatusRow,
  type BrainItemReport,
  type BrainProcessResult,
  type BrainQueueItem,
} from './types'

/**
 * The brain intake's door (plan/phase-brain-wiki.md W1) — what modules and the compilers call:
 *
 * - modules: `reportToBrain(report | reports)` after their own write committed;
 * - compilers (graph W2, wiki W3): `nextItemsFor(consumer, limit)` then `markProcessed(…)` per item.
 *
 * The intake is the kernel's: it writes through the admin pool (past RLS, like the job queue's
 * drain), so a member's request can report an item whose audience they are not in (a document they
 * just made private). Members never read brain_item through this door; their reads go through
 * RLS (enable_rls.sql: brain_item_audience_read).
 */

let adminDb: AppDatabase | undefined

/** The intake's handle: one small admin pool, opened on first use. */
export async function brainIntakeDb(): Promise<AppDatabase> {
  if (adminDb) return adminDb
  const { getAdminDatabaseUrl } = await import('$lib/server/job-queue/admin-db')
  const schema = await import('$lib/server/db/schema')
  adminDb = drizzle(postgres(getAdminDatabaseUrl(), { max: 2, idle_timeout: 30 }), { schema }) as unknown as AppDatabase
  return adminDb
}

/**
 * Reports what happened to one or more source items. Each report is validated first (a malformed
 * one throws before anything is stored), then applied idempotently per source version. Throws on
 * a storage failure — the caller's write already happened; `brain.intake_backfill` repairs a gap.
 * A report sent within a trace (a chat reply's) makes it the items' cause (./cause.ts).
 */
export async function reportToBrain(
  reports: BrainItemReport | readonly BrainItemReport[],
  db?: AppDatabase,
): Promise<BrainIngestOutcome[]> {
  const list = (Array.isArray(reports) ? reports : [reports]).map(parseBrainItemReport)
  const handle = db ?? (await brainIntakeDb())
  const cause = currentBrainCause()
  const outcomes: BrainIngestOutcome[] = []
  for (const report of list) outcomes.push(await store.ingestReport(handle, report, cause))
  return outcomes
}

/** The next items `consumer` has to build or (deleted: true) remove, oldest change first. */
export async function nextItemsFor(consumer: BrainConsumer, limit: number, db?: AppDatabase): Promise<BrainQueueItem[]> {
  return store.nextItemsFor(db ?? (await brainIntakeDb()), consumer, limit)
}

/** Claims up to `limit` of `consumer`'s queued items with a lease (store.ts claimItemsFor): no other pass takes them meanwhile. */
export async function claimItemsFor(consumer: BrainConsumer, limit: number, db?: AppDatabase): Promise<BrainQueueItem[]> {
  const handle = db ?? (await brainIntakeDb())
  const room = await (await import('$lib/server/plan')).planGate.memoryRoom()
  if (room === null) return store.claimItemsFor(handle, consumer, limit)
  // Full: nothing new is learned and it stays queued (an upgrade picks it up), but what the brain already
  // holds still follows its source: a deletion or a narrowed audience must never wait for a payment.
  if (room === 0) return store.claimItemsFor(handle, consumer, limit, undefined, { onlyKnown: true })
  return store.claimItemsFor(handle, consumer, Math.min(limit, room))
}

/** Hands claimed items back unprocessed: queued as before, attempts untouched. */
export async function releaseClaims(consumer: BrainConsumer, itemIds: readonly string[], db?: AppDatabase): Promise<void> {
  return store.releaseClaims(db ?? (await brainIntakeDb()), consumer, itemIds)
}

/** Records one finished compiler pass (brain.intake_status: pace and early stops). */
export async function recordPass(pass: BrainPassRecord, db?: AppDatabase): Promise<void> {
  return store.recordPass(db ?? (await brainIntakeDb()), pass)
}

/** Each compiler's recent pace (brain.intake_status). */
export async function brainConsumerRates(db?: AppDatabase): Promise<BrainConsumerRate[]> {
  return store.consumerRates(db ?? (await brainIntakeDb()))
}

/** `consumer` finished or failed `itemId` at `version`; false = the item changed meanwhile and stays queued. */
export async function markProcessed(
  consumer: BrainConsumer,
  itemId: string,
  version: number,
  result: BrainProcessResult,
  db?: AppDatabase,
): Promise<boolean> {
  return store.markProcessed(db ?? (await brainIntakeDb()), consumer, itemId, version, result)
}

/** Counts per module, kind and consumer queue (brain.intake_status). */
export async function brainIntakeStatus(db?: AppDatabase): Promise<BrainIntakeStatusRow[]> {
  return store.intakeStatus(db ?? (await brainIntakeDb()))
}

/** Items a compiler failed on, newest first, with the reason (brain.intake_failures). */
/** Queues failed items again with fresh attempts (brain.intake_retry); returns how many. */
export async function brainRequeueFailed(opts: { consumer?: BrainConsumer }, db?: AppDatabase): Promise<number> {
  return store.requeueFailed(db ?? (await brainIntakeDb()), opts)
}

export async function brainFailedItems(opts: { consumer?: BrainConsumer; limit: number }, db?: AppDatabase): Promise<BrainFailedItem[]> {
  return store.failedItems(db ?? (await brainIntakeDb()), opts)
}
