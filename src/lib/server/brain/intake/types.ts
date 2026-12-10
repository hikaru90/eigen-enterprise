import { z } from 'zod'

/**
 * The brain's intake contract (plan/phase-brain-wiki.md §3 + W1, plan/phase-company-brain.md CB6).
 *
 * Modules report what happened as `BrainItemReport`s through `reportToBrain` (./port.ts). One ingest
 * keeps the newest version of every source item in `brain_item` and hands each change to every
 * compiler (`BrainConsumer`) through its own queue (`brain_item_consumer_state`):
 *
 *   module ──reportToBrain──► brain_item ──┬─► nextItemsFor('graph') … markProcessed('graph', …)
 *                                          └─► nextItemsFor('wiki')  … markProcessed('wiki', …)
 *
 * Rules every reporter keeps:
 * - `version` is monotonic per source item (a number, e.g. the row's updated_at in ms). The same
 *   version again is a no-op, an older one is ignored, so a report can be repeated safely (backfill).
 * - A deletion is a report too (`op: 'delete'`), versioned like an upsert. So is a narrowed dial
 *   when the new audience is outside what the reporter reports (a company Memory document made
 *   private is reported as a delete): the compilers then remove what they built from it.
 * - The audience is the item's dial at report time, decided by the module from its own sharing
 *   state (structured data, never guessed from text):
 *   - `company`: shared with the whole company. **Only company items may ever feed the wiki**
 *     (wiki text is quotable to every colleague, plan/phase-brain-wiki.md §3.1).
 *   - `members`: exactly these people (a private channel, a DM, a file shared with some people).
 *   - `owner`: the owner alone.
 * - `text` is plain text or Markdown; the brain never reads the module's tables itself.
 */

export const BRAIN_CONSUMERS = ['graph', 'wiki'] as const
/** A compiler that drains the intake: the company graph (W2) or the company wiki (W3). */
export type BrainConsumer = (typeof BRAIN_CONSUMERS)[number]

export type BrainAudience =
  | { kind: 'company' }
  | { kind: 'members'; userIds: string[] }
  | { kind: 'owner' }

/** Structured hints from the module about what the item is about (never parsed from its text). */
export type BrainEntityHints = {
  /** Memory project (canonical_entity id) the item belongs to. */
  projectId?: string
  /** People the item is about or involves, by user id. */
  userIds?: string[]
  /** The company wiki page a correction is about (sourceModule `brain`, kind `correction`; W5). */
  wikiSlug?: string
}

export type BrainItem = {
  /** The reporting module's id (e.g. `memory`, `website`). */
  sourceModule: string
  /** One of the kinds the module declares in its manifest's `brain.kinds` (e.g. `document`, `project`, `page`). */
  sourceKind: string
  /** The item's id inside its module (stable across versions). */
  sourceId: string
  /** Monotonic per source item: same = no-op, lower = ignored. A non-negative safe integer. */
  version: number
  /** Who owns it; null = the company itself (a website page). */
  ownerUserId: string | null
  audience: BrainAudience
  title: string
  /** Plain text or Markdown. */
  text: string
  occurredAt: Date
  /** Where a citation points: an app path (`/m/memory/…`) or a URL. */
  ref: string
  entityHints?: BrainEntityHints
}

export type BrainItemKey = Pick<BrainItem, 'sourceModule' | 'sourceKind' | 'sourceId'>

export type BrainItemReport =
  | { op: 'upsert'; item: BrainItem }
  | { op: 'delete'; key: BrainItemKey; version: number }

/** What one report did: stored as new/changed, removed, or nothing (same or older version). */
export type BrainIngestOutcome = 'inserted' | 'updated' | 'deleted' | 'unchanged' | 'stale'

/** The meta level of a company item (`brain.meta_level`, in shadow: logged, not yet used for filtering). */
export const BRAIN_META_LEVELS = ['shared', 'abstract', 'private'] as const
export type BrainMetaLevel = (typeof BRAIN_META_LEVELS)[number]

/** One item as a compiler reads it from its queue. `deleted` = remove everything built from it. */
export type BrainQueueItem = BrainItem & {
  id: string
  deleted: boolean
}

/**
 * What a compiler reports back for one item at one version. A failure says whether trying the same
 * version again can succeed (`retry`): only a transient transport failure can (a provider 5xx, a
 * timeout); a model answer that failed validation, a reply that ran out of budget or any other
 * error fails the same way again and would only be paid for again (owner, 2026-12-10: "limit retries").
 */
export type BrainProcessResult = { ok: true } | { ok: false; error: string; retry: boolean }

/**
 * Why a compiler pass stopped before its items ran out: the AI budget cap was reached (the payer's
 * daily cap, or the pass's own spend or call cap), the provider answered rate-limited, or an item
 * failed (a broken provider then costs one failure per pass, not the whole queue). The items it had
 * not finished stay queued (not failed) for the next pass.
 */
export const BRAIN_PASS_STOPS = ['budget', 'rate_limited', 'failure'] as const
export type BrainPassStop = (typeof BRAIN_PASS_STOPS)[number]

/** One finished compiler pass, as brain_intake_pass records it. */
export type BrainPassRecord = {
  consumer: BrainConsumer
  startedAt: Date
  finishedAt: Date
  claimed: number
  processed: number
  failed: number
  released: number
  concurrency: number
  stoppedBy: BrainPassStop | null
}

/** A compiler's recent pace (brain.intake_status): over its last passes. */
export type BrainConsumerRate = {
  consumer: BrainConsumer
  /** How many recent passes the numbers cover (0 = none recorded yet). */
  passes: number
  /** Items finished (processed + failed) per pass, on average. */
  itemsPerPass: number
  /** Items finished per minute of pass time. */
  itemsPerMinute: number
  concurrency: number | null
  lastPassAt: string | null
  /** Why the last pass stopped early, or null when it ran out of items. */
  lastStoppedBy: BrainPassStop | null
  lastReleased: number
}

export type BrainIntakeStatusRow = {
  sourceModule: string
  sourceKind: string
  /** Live items (not deleted). */
  items: number
  deleted: number
  consumers: Record<BrainConsumer, { pending: number; processed: number; failed: number }>
}

const userId = z.string().min(1)
const version = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const keyFields = {
  sourceModule: z.string().regex(/^[a-z][a-z0-9-]*$/),
  sourceKind: z.string().regex(/^[a-z][a-z0-9_]*$/),
  sourceId: z.string().min(1),
}

export const brainAudienceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('company') }).strict(),
  z.object({ kind: z.literal('members'), userIds: z.array(userId).min(1) }).strict(),
  z.object({ kind: z.literal('owner') }).strict(),
])

export const brainItemSchema = z
  .object({
    ...keyFields,
    version,
    ownerUserId: userId.nullable(),
    audience: brainAudienceSchema,
    title: z.string(),
    text: z.string(),
    occurredAt: z.date(),
    ref: z.string().min(1),
    entityHints: z
      .object({ projectId: z.string().min(1).optional(), userIds: z.array(userId).optional(), wikiSlug: z.string().min(1).max(200).optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((item) => item.audience.kind !== 'owner' || item.ownerUserId !== null, {
    message: 'an owner-only item needs an ownerUserId',
  })

export const brainItemReportSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('upsert'), item: brainItemSchema }).strict(),
  z.object({ op: z.literal('delete'), key: z.object(keyFields).strict(), version }).strict(),
])

/** Validates a report at the door (fails loud on a malformed one; nothing is stored). */
export function parseBrainItemReport(report: unknown): BrainItemReport {
  return brainItemReportSchema.parse(report) as BrainItemReport
}

/** True when `userId` may read an item with this audience (the same rule as the RLS policy). */
export function audienceAdmits(audience: BrainAudience, ownerUserId: string | null, userId: string): boolean {
  if (audience.kind === 'company') return true
  if (audience.kind === 'members') return audience.userIds.includes(userId) || ownerUserId === userId
  return ownerUserId === userId
}

/** One item a compiler failed on (brain.intake_failures): where it comes from and why, never its title or text. */
export type BrainFailedItem = {
  consumer: BrainConsumer
  sourceModule: string
  sourceKind: string
  sourceId: string
  ref: string
  version: number
  attempts: number
  /** Whether the compiler still retries it (attempts under the limit); else it waits for a new version. */
  retrying: boolean
  error: string | null
  failedAt: string
}
