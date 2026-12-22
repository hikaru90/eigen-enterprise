import type { GraphProjection } from './age'
import type { GraphExtraction, GraphItemRef } from './extract'
import { brainIntakeConcurrency, brainItemsPerPass, runIntakePass } from '$lib/server/brain/intake/pass'
import type { BrainPassRecord, BrainPassStop, BrainProcessResult, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { foldLexicalChars } from '$lib/server/memory/lexical-fold'
import { accessKeysFor } from './access'
import { resolveAddress, resolveMember, resolveMention, type GraphEntity, type ResolverDeps, type ResolverStore } from './resolve'
import { compiledVersion, removeContent, writeContent } from './store'

/**
 * The graph compiler (plan/phase-brain-wiki.md W2 step 5): drains the intake's `graph` queue on the
 * job-queue tick (./tick.ts). Per item version, idempotent:
 *
 *   deleted → remove its content (mentions + activity cascade) and its projection;
 *   otherwise → embed + extract (Clef gate, names from the gateway, Clef kinds + relations) → resolve each name (resolve.ts: members by structure,
 *   then address identifier / key / alias / Clef), the hinted members and structured addresses → write content, mentions, activity
 *   (one transaction) → project to AGE.
 *
 * A version the graph already holds is not compiled again. A pass (../intake/pass.ts) claims up to
 * BRAIN_INTAKE_ITEMS_PER_PASS items and compiles BRAIN_INTAKE_CONCURRENCY at once, within a model-call
 * budget; it stops early on the payer's AI cap, a rate-limited provider (those items stay queued) or
 * the first failure (that item is marked failed; the intake retries it up to its attempt limit).
 * Running items in parallel is safe here: entities are created idempotently on (kind, key)
 * (store.ts createEntity) and each item writes only its own content row.
 */

export type CompilerDeps = {
  db: AppDatabase
  store: ResolverStore
  /** Who pays for an item's model calls: its owner, or the company owner for a company-owned item. */
  payerOf: (item: BrainQueueItem) => Promise<string>
  /** The content's vector (gateway embedding). */
  embedContent: (payer: string, text: string) => Promise<number[]>
  /** An entity label's vector (gateway embedding). */
  embedLabel: (payer: string, label: string) => Promise<number[]>
  /** Clef gate, the names (gateway), Clef kinds and relations (extract.ts); `id`/`source` go to the decision log. */
  extract: (payer: string, item: GraphItemRef) => Promise<GraphExtraction>
  same: (payer: string) => ResolverDeps['same']
  seal: (item: BrainQueueItem, plaintext: string) => Promise<string>
  projection: GraphProjection
  /** Claims up to `limit` queued items (a lease: no other pass takes them meanwhile). */
  next: (limit: number) => Promise<BrainQueueItem[]>
  mark: (item: BrainQueueItem, result: BrainProcessResult) => Promise<boolean>
  /** Hands claimed items back unprocessed (the pass stopped early). */
  release: (itemIds: readonly string[]) => Promise<void>
  record: (pass: BrainPassRecord) => Promise<void>
}

export type CompileOutcome = 'compiled' | 'removed' | 'unchanged'

/** The model-call budget of one pass (embeddings, extraction, Clef): the pass starts no new item once it is spent. 12 per item, as before (120 for 10). */
export const MAX_CALLS_PER_TICK = 480

export function contentText(item: { title: string; text: string }): string {
  return item.title.trim() ? `${item.title.trim()}\n\n${item.text}` : item.text
}

export async function compileItem(deps: CompilerDeps, item: BrainQueueItem, countCall: () => void = () => {}): Promise<CompileOutcome> {
  if (item.deleted) {
    const contentId = await removeContent(deps.db, item.id)
    if (contentId) await deps.projection.removeContent(contentId)
    return 'removed'
  }
  const held = await compiledVersion(deps.db, item.id)
  if (held !== null && held >= item.version) return 'unchanged'

  const payer = await deps.payerOf(item)
  const plaintext = contentText(item)
  const counted = <A extends unknown[], R>(fn: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    countCall()
    return fn(...a)
  }
  const embedding = await counted(deps.embedContent)(payer, plaintext)
  const extraction = await counted(deps.extract)(payer, { id: item.id, source: `${item.sourceModule}.${item.sourceKind}`, title: item.title, text: item.text })
  const resolver: ResolverDeps = { store: deps.store, embed: counted((label: string) => deps.embedLabel(payer, label)), same: counted(deps.same(payer)) }

  const byName = new Map<string, GraphEntity>()
  const mentioned = new Map<string, GraphEntity>()
  const context = plaintext.slice(0, 600)
  for (const e of extraction.entities) {
    const r = await resolveMention(resolver, e, { itemId: item.id, context })
    byName.set(e.name, r.entity)
    mentioned.set(r.entity.id, r.entity)
  }
  // People the module says the item involves (structure, never parsed from text). Only a human member
  // is a person entity: someone removed since the item was reported, or an AI co-worker, gets no link.
  for (const userId of item.entityHints?.userIds ?? []) {
    const member = await deps.store.memberById(userId)
    if (!member) {
      console.info('[brain] graph: hinted user is no human member, no person link', { itemId: item.id, userId })
      continue
    }
    const r = await resolveMember(resolver, member, item.id)
    mentioned.set(r.entity.id, r.entity)
  }
  // People the item involves by a structured address (a mail's From/To, a meeting's guests): the address
  // keys the person (resolve.ts resolveAddress). An unknown address without a name links no one.
  for (const hint of item.entityHints?.addresses ?? []) {
    const r = await resolveAddress(resolver, hint, { itemId: item.id, context })
    if (r) mentioned.set(r.entity.id, r.entity)
  }
  const activity = extraction.relations
    .map((rel) => ({ actor: byName.get(rel.subject), verb: rel.verb, object: byName.get(rel.object) }))
    .filter((a): a is { actor: GraphEntity; verb: typeof a.verb; object: GraphEntity } => !!a.actor && !!a.object && a.actor.id !== a.object.id)
    .map((a) => ({ actorEntityId: a.actor.id, verb: a.verb, objectEntityId: a.object.id }))

  const accessKeys = accessKeysFor(item)
  const contentId = await writeContent(deps.db, {
    itemId: item.id,
    itemVersion: item.version,
    sourceModule: item.sourceModule,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    ref: item.ref,
    ownerUserId: item.ownerUserId,
    audience: item.audience,
    sealedText: await deps.seal(item, plaintext),
    lexicalText: foldLexicalChars(plaintext),
    embedding,
    occurredAt: item.occurredAt,
    accessKeys,
    mentions: [...mentioned.keys()],
    activity,
  })
  await deps.projection.upsertContent({
    contentId,
    itemId: item.id,
    accessKeys,
    entities: [...mentioned.values()].map((e) => ({ id: e.id, kind: e.kind, label: e.label })),
    activity,
  })
  return 'compiled'
}

export type CompilerPassResult = {
  compiled: number
  removed: number
  unchanged: number
  failed: number
  /** Claimed but handed back unprocessed: they wait for the next pass. */
  released: number
  calls: number
  stoppedBy: BrainPassStop | null
}

export async function runGraphCompilerPass(
  deps: CompilerDeps,
  opts: { limit?: number; maxCalls?: number; concurrency?: number } = {},
): Promise<CompilerPassResult> {
  const counts = { compiled: 0, removed: 0, unchanged: 0 }
  const r = await runIntakePass(
    {
      claim: deps.next,
      process: async (item) => {
        let calls = 0
        const outcome = await compileItem(deps, item, () => {
          calls += 1
        })
        counts[outcome] += 1
        return { calls }
      },
      mark: deps.mark,
      release: deps.release,
      record: deps.record,
    },
    {
      consumer: 'graph',
      concurrency: opts.concurrency ?? brainIntakeConcurrency(),
      limit: opts.limit ?? brainItemsPerPass(),
      maxCalls: opts.maxCalls ?? MAX_CALLS_PER_TICK,
    },
  )
  return { ...counts, failed: r.failed, released: r.released, calls: r.calls, stoppedBy: r.stoppedBy }
}
