import type { EntityDuplicateChoice, EntityDuplicateInput } from './dedupe-kind'
import type { BrainEntityKind } from './kinds'
import type { BrainDedupeStatus } from '$lib/server/db/company-graph.schema'
import { ENTITY_DUPLICATE_SURE } from './dedupe-kind'

/**
 * The company brain's background dedupe (round 6 X8). Duplicates made before the intake's own
 * dedupe (resolve.ts) stay in the graph; a recurring pass on the brain lane finds them:
 *
 *   candidates (structure + vectors only: same kind, live, not two members, cosine distance under
 *   DEDUPE_MAX_DISTANCE, never a pair looked at before) + what the graph observed about both
 *   → Jev `brain.entity_duplicate` per pair → sure `same` → merge (the brain.entity_merge path; who =
 *   the dedupe job, decision id logged); sure `different` → remembered; not sure → left apart
 *   (status `waiting`). No one is asked (owner, 2026-12-07).
 *
 * A pair left apart is looked at again only on new evidence since the last look: a name was added to
 * or removed from either entry, or the less mentioned one is mentioned at least twice as often (so a
 * pair comes back a handful of times in its life, never every pass). An admin can decide one any time
 * (brain.dedupe_decide); a person's answer and a sure `different` are never looked at again.
 *
 * Each pass looks at DEDUPE_PAIRS_PER_RUN pairs at most, new ones first; the first failure ends the
 * pass loud (the pair stays as it was, so the next pass looks at it again).
 */

export const DEDUPE_KINDS: BrainEntityKind[] = ['person', 'organisation']
/** Cosine distance under which two entities of one kind are a pair worth asking Jev about. */
export const DEDUPE_MAX_DISTANCE = 0.25
export const DEDUPE_PAIRS_PER_RUN = 6

export type DedupeEntity = {
  id: string
  label: string
  aliases: string[]
  memberUserId: string | null
  mentions: number
  createdAt: Date
}
export type DedupeCandidate = {
  kind: BrainEntityKind
  a: DedupeEntity
  b: DedupeEntity
  distance: number
}

/** What the graph observed about a pair (dedupe-kind.ts reads it beside the names). */
export type DedupeEvidence = {
  a: string[]
  b: string[]
  between: string[]
  namedTogether: number
}

export type DedupeAnswer = { choice: EntityDuplicateChoice; by: string }

export type DedupePair = {
  id: string
  entityA: string
  entityB: string
  aLabel: string
  bLabel: string
  kind: BrainEntityKind
  distance: number
  status: BrainDedupeStatus
  decisionId: string | null
  decidedBy: string | null
  mergedInto: string | null
  updatedAt: Date
}

export type DedupeStore = {
  /** Live pairs (entity_a < entity_b) of these kinds within maxDistance, never recorded, nearest first. */
  candidates(
    kinds: BrainEntityKind[],
    maxDistance: number,
    limit: number,
  ): Promise<DedupeCandidate[]>
  /** Live pairs left apart (`waiting`, never two members) with new evidence since the last look, longest ago first. */
  reconsider(limit: number): Promise<DedupeCandidate[]>
  evidence(aId: string, bId: string): Promise<DedupeEvidence>
  /** Waiting pairs whose Needs-you question (asked before 0249) a person answered: still to be applied. */
  answered(): Promise<Array<{ pair: DedupePair; answer: DedupeAnswer }>>
  /** Records a pair's outcome (insert, or update an existing row of the pair). */
  record(row: {
    entityA: string
    entityB: string
    kind: BrainEntityKind
    distance: number
    status: BrainDedupeStatus
    decisionId: string | null
    decidedBy: string | null
    mergedInto: string | null
    namesSeen: number | null
    mentionsSeen: number | null
  }): Promise<void>
  /** `waiting`: only pairs whose two entities are live (a merge elsewhere leaves nothing to decide). */
  pairs(status: BrainDedupeStatus | null, limit: number): Promise<DedupePair[]>
  pair(id: string): Promise<DedupePair | null>
  counts(): Promise<Record<BrainDedupeStatus, number>>
  /** These entities as they are now, only the live ones (not merged into another). */
  liveEntities(ids: string[]): Promise<DedupeEntity[]>
}

/** What one Jev decision means for the pair. */
export type PairVerdict = {
  action: 'merge' | 'different' | 'waiting'
  decisionId: string
  decidedBy: string | null
}

export type JevAnswer = { choice: EntityDuplicateChoice; confidence: number; decisionId: string }

export type DedupeDeps = {
  store: DedupeStore
  /** The company owner: pays for the Jev calls. */
  owner: () => Promise<string>
  decide: (input: EntityDuplicateInput, payer: string) => Promise<JevAnswer>
  /** brain.entity_merge's path (aliases, mentions, activity, the projection), logging the decision. */
  merge: (fromId: string, intoId: string, decisionId: string) => Promise<void>
}

/** Only a sure answer counts; anything else leaves the pair apart. */
export function verdictOf(r: JevAnswer): PairVerdict {
  if (r.confidence < ENTITY_DUPLICATE_SURE)
    return { action: 'waiting', decisionId: r.decisionId, decidedBy: null }
  return {
    action: r.choice === 'same' ? 'merge' : 'different',
    decisionId: r.decisionId,
    decidedBy: 'jev',
  }
}

/** Which entity lives on: a member's, else the more mentioned, else the older (structure only). */
export function mergeDirection(a: DedupeEntity, b: DedupeEntity): { from: string; into: string } {
  const keepA = a.memberUserId
    ? true
    : b.memberUserId
      ? false
      : a.mentions !== b.mentions
        ? a.mentions > b.mentions
        : a.createdAt <= b.createdAt
  return keepA ? { from: b.id, into: a.id } : { from: a.id, into: b.id }
}

export type DedupeRunResult = {
  looked: number
  merged: number
  different: number
  waiting: number
  settled: number
}

const sideOf = (e: DedupeEntity, observed: string[]) => ({
  id: e.id,
  label: e.label,
  aliases: e.aliases,
  member: e.memberUserId !== null,
  mentions: e.mentions,
  observed,
})

/**
 * Applies a verdict to a pair whose two entities are both live. `merge` runs brain.entity_merge's
 * path; the row says who decided (`jev` or the person) and which decision.
 */
async function apply(
  deps: DedupeDeps,
  kind: BrainEntityKind,
  a: DedupeEntity,
  b: DedupeEntity,
  distance: number,
  v: PairVerdict,
): Promise<{ status: BrainDedupeStatus; mergedInto: string | null }> {
  const row = {
    entityA: a.id,
    entityB: b.id,
    kind,
    distance,
    decisionId: v.decisionId,
    decidedBy: v.decidedBy,
    namesSeen: a.aliases.length + b.aliases.length,
    mentionsSeen: Math.min(a.mentions, b.mentions),
  }
  if (v.action === 'merge') {
    const { from, into } = mergeDirection(a, b)
    await deps.merge(from, into, v.decisionId)
    await deps.store.record({ ...row, status: 'merged', mergedInto: into })
    return { status: 'merged', mergedInto: into }
  }
  const status: BrainDedupeStatus = v.action === 'different' ? 'different' : 'waiting'
  await deps.store.record({ ...row, status, mergedInto: null })
  return { status, mergedInto: null }
}

/**
 * A person's answer to a waiting pair (brain.dedupe_decide, or a question from before 0249). When one side was merged
 * meanwhile (by hand, or with another pair) there is nothing left to merge: the pair is closed as
 * `different` with the person as decider, and the caller is told so (`gone: true`).
 */
export async function applyAnswer(
  deps: DedupeDeps,
  p: DedupePair,
  answer: DedupeAnswer,
): Promise<{ status: BrainDedupeStatus; mergedInto: string | null; gone: boolean }> {
  if (!p.decisionId) throw new Error(`brain_dedupe_pair ${p.id} waits with no decision.`)
  const live = await deps.store.liveEntities([p.entityA, p.entityB])
  const a = live.find((e) => e.id === p.entityA)
  const b = live.find((e) => e.id === p.entityB)
  if (!a || !b) {
    await deps.store.record({
      entityA: p.entityA,
      entityB: p.entityB,
      kind: p.kind,
      distance: p.distance,
      status: 'different',
      decisionId: p.decisionId,
      decidedBy: answer.by,
      mergedInto: null,
      namesSeen: null,
      mentionsSeen: null,
    })
    return { status: 'different', mergedInto: null, gone: true }
  }
  const v: PairVerdict = {
    action: answer.choice === 'same' ? 'merge' : 'different',
    decisionId: p.decisionId,
    decidedBy: answer.by,
  }
  return { ...(await apply(deps, p.kind, a, b, p.distance, v)), gone: false }
}

/** One dedupe pass: apply answered questions, then up to `limit` pairs. Throws on the first failure. */
export async function runDedupePass(
  deps: DedupeDeps,
  limit = DEDUPE_PAIRS_PER_RUN,
): Promise<DedupeRunResult> {
  const result: DedupeRunResult = { looked: 0, merged: 0, different: 0, waiting: 0, settled: 0 }
  for (const { pair, answer } of await deps.store.answered()) {
    await applyAnswer(deps, pair, answer)
    result.settled++
  }
  const candidates = await deps.store.candidates(DEDUPE_KINDS, DEDUPE_MAX_DISTANCE, limit)
  if (candidates.length < limit)
    candidates.push(...(await deps.store.reconsider(limit - candidates.length)))
  if (candidates.length === 0) return result
  const owner = await deps.owner()
  const merged = new Set<string>()
  for (const c of candidates) {
    // An entity merged earlier in this pass is no longer live: its other pairs wait for the next pass.
    if (merged.has(c.a.id) || merged.has(c.b.id)) continue
    const seen = await deps.store.evidence(c.a.id, c.b.id)
    const answer = await deps.decide(
      {
        kind: c.kind,
        a: sideOf(c.a, seen.a),
        b: sideOf(c.b, seen.b),
        namedTogether: seen.namedTogether,
        between: seen.between,
      },
      owner,
    )
    const { status } = await apply(deps, c.kind, c.a, c.b, c.distance, verdictOf(answer))
    result.looked++
    if (status === 'merged') {
      result.merged++
      merged.add(c.a.id).add(c.b.id)
    } else result[status]++
  }
  return result
}
