import type { GraphProjection } from './age'
import type { GraphExtraction } from './extract'
import type { BrainProcessResult, BrainQueueItem } from '$lib/server/brain/intake/types'
import type { AppDatabase } from '$lib/server/db/context'
import { foldLexicalChars } from '$lib/server/memory/lexical-fold'
import { accessKeysFor } from './access'
import { resolveMember, resolveMention, type GraphEntity, type ResolverDeps, type ResolverStore } from './resolve'
import { compiledVersion, removeContent, writeContent } from './store'
import { brainErrorMessage } from '../error-message'

/**
 * The graph compiler (plan/phase-brain-wiki.md W2 step 5): drains the intake's `graph` queue on the
 * job-queue tick (./tick.ts). Per item version, idempotent:
 *
 *   deleted → remove its content (mentions + activity cascade) and its projection;
 *   otherwise → embed + extract (gateway) → resolve each name (resolve.ts: members by structure,
 *   then key / alias / Jev) → write content, mentions, activity (one transaction) → project to AGE.
 *
 * A version the graph already holds is not compiled again. Each tick has a model-call budget; the
 * first failure marks the item failed (the intake retries it up to its attempt limit) and ends the pass.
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
  extract: (payer: string, item: { title: string; text: string }) => Promise<GraphExtraction>
  same: (payer: string) => ResolverDeps['same']
  seal: (item: BrainQueueItem, plaintext: string) => Promise<string>
  projection: GraphProjection
  next: (limit: number) => Promise<BrainQueueItem[]>
  mark: (item: BrainQueueItem, result: BrainProcessResult) => Promise<boolean>
}

export type CompileOutcome = 'compiled' | 'removed' | 'unchanged'

/** The model-call budget of one tick (embeddings, extraction, Jev): the pass stops before the next item once it is spent. */
export const MAX_CALLS_PER_TICK = 120
export const GRAPH_ITEMS_PER_TICK = 10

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
  const extraction = await counted(deps.extract)(payer, { title: item.title, text: item.text })
  const resolver: ResolverDeps = { store: deps.store, embed: counted((label: string) => deps.embedLabel(payer, label)), same: counted(deps.same(payer)) }

  const byName = new Map<string, GraphEntity>()
  const mentioned = new Map<string, GraphEntity>()
  const context = plaintext.slice(0, 600)
  for (const e of extraction.entities) {
    const r = await resolveMention(resolver, e, { itemId: item.id, context })
    byName.set(e.name, r.entity)
    mentioned.set(r.entity.id, r.entity)
  }
  // People the module says the item involves (structure, never parsed from text).
  for (const userId of item.entityHints?.userIds ?? []) {
    const member = await deps.store.memberById(userId)
    if (!member) throw new Error(`brain item ${item.id}: entityHints.userIds names ${userId}, who is not a member`)
    const r = await resolveMember(resolver, member, item.id)
    mentioned.set(r.entity.id, r.entity)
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

export type CompilerPassResult = { compiled: number; removed: number; unchanged: number; failed: number; calls: number; stoppedByBudget: boolean }

export async function runGraphCompilerPass(deps: CompilerDeps, opts: { limit?: number; maxCalls?: number } = {}): Promise<CompilerPassResult> {
  const maxCalls = opts.maxCalls ?? MAX_CALLS_PER_TICK
  const result: CompilerPassResult = { compiled: 0, removed: 0, unchanged: 0, failed: 0, calls: 0, stoppedByBudget: false }
  const items = await deps.next(opts.limit ?? GRAPH_ITEMS_PER_TICK)
  for (const item of items) {
    if (result.calls >= maxCalls) {
      result.stoppedByBudget = true
      break
    }
    try {
      const outcome = await compileItem(deps, item, () => {
        result.calls += 1
      })
      result[outcome] += 1
      await deps.mark(item, { ok: true })
    } catch (err) {
      result.failed += 1
      const message = brainErrorMessage(err)
      console.error('[brain-graph] compile failed', { item: `${item.sourceModule}/${item.sourceKind}/${item.sourceId}@${item.version}`, message })
      await deps.mark(item, { ok: false, error: message })
      break
    }
  }
  return result
}
