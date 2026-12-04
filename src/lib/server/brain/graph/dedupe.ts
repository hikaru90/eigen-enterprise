import type { EntityDuplicateChoice, EntityDuplicateInput } from './dedupe-kind'
import type { BrainEntityKind } from './kinds'
import type { BrainDedupeStatus } from '$lib/server/db/company-graph.schema'

/**
 * The company brain's background dedupe (round 6 X8). Duplicates made before the intake's own
 * dedupe (resolve.ts) stay in the graph; a recurring pass on the brain lane finds them:
 *
 *   candidates (structure + vectors only: same kind, live, not two members, cosine distance under
 *   DEDUPE_MAX_DISTANCE, never a pair looked at before) → Jev `brain.entity_duplicate` per pair →
 *   sure `same` → merge (the brain.entity_merge path; who = the dedupe job, decision id logged);
 *   sure `different` → remembered; unsure → a Needs-you question to the company owner (waiting).
 *
 * A waiting pair a person answered (in Needs you, or brain.dedupe_decide) is settled at the start
 * of the next pass. Each pass looks at DEDUPE_PAIRS_PER_RUN pairs at most; the first failure ends
 * the pass loud (the pair stays unrecorded, so the next pass asks it again).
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
  }): Promise<void>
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

export type DecideOutcome =
  | {
      outcome: 'decided'
      choice: EntityDuplicateChoice
      source: 'jev' | 'current_judge' | 'human'
      decisionId: string
    }
  | { outcome: 'pending'; decisionId: string }
  | { outcome: 'observed'; decisionId: string }

export type DedupeDeps = {
  store: DedupeStore
  /** The company owner: pays for the Jev calls and answers the unsure pairs. */
  owner: () => Promise<string>
  decide: (input: EntityDuplicateInput) => Promise<DecideOutcome>
  /** A waiting pair's question: the person's answer and who gave it, or null while still open. */
  answerOf: (decisionId: string) => Promise<{ choice: EntityDuplicateChoice; by: string } | null>
  /** brain.entity_merge's path (aliases, mentions, activity, the projection), logging the decision. */
  merge: (fromId: string, intoId: string, decisionId: string) => Promise<void>
}

/** Maps a decide() result for an enforced kind; `observed` means the kind is not enforced — a bug. */
export function verdictOf(r: DecideOutcome, owner: string): PairVerdict {
  if (r.outcome === 'pending')
    return { action: 'waiting', decisionId: r.decisionId, decidedBy: null }
  if (r.outcome === 'observed')
    throw new Error('brain.entity_duplicate must be enforced: decide() only observed.')
  const decidedBy = r.source === 'human' ? owner : 'jev'
  return {
    action: r.choice === 'same' ? 'merge' : 'different',
    decisionId: r.decisionId,
    decidedBy,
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

const sideOf = (e: DedupeEntity) => ({
  id: e.id,
  label: e.label,
  aliases: e.aliases,
  member: e.memberUserId !== null,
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
 * A person's answer to a waiting pair (Needs you, or brain.dedupe_decide). When one side was merged
 * meanwhile (by hand, or with another pair) there is nothing left to merge: the pair is closed as
 * `different` with the person as decider, and the caller is told so (`gone: true`).
 */
export async function applyAnswer(
  deps: DedupeDeps,
  p: DedupePair,
  answer: { choice: EntityDuplicateChoice; by: string },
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

/** One dedupe pass: settle answered questions, then up to `limit` new pairs. Throws on the first failure. */
export async function runDedupePass(
  deps: DedupeDeps,
  limit = DEDUPE_PAIRS_PER_RUN,
): Promise<DedupeRunResult> {
  const result: DedupeRunResult = { looked: 0, merged: 0, different: 0, waiting: 0, settled: 0 }
  for (const p of await deps.store.pairs('waiting', 200)) {
    if (!p.decisionId) throw new Error(`brain_dedupe_pair ${p.id} waits with no decision.`)
    const answer = await deps.answerOf(p.decisionId)
    if (!answer) continue
    await applyAnswer(deps, p, answer)
    result.settled++
  }
  const candidates = await deps.store.candidates(DEDUPE_KINDS, DEDUPE_MAX_DISTANCE, limit)
  if (candidates.length === 0) return result
  const owner = await deps.owner()
  const merged = new Set<string>()
  for (const c of candidates) {
    // An entity merged earlier in this pass is no longer live: its other pairs wait for the next pass.
    if (merged.has(c.a.id) || merged.has(c.b.id)) continue
    const r = await deps.decide({ kind: c.kind, a: sideOf(c.a), b: sideOf(c.b), askUserId: owner })
    const { status } = await apply(deps, c.kind, c.a, c.b, c.distance, verdictOf(r, owner))
    result.looked++
    if (status === 'merged') {
      result.merged++
      merged.add(c.a.id).add(c.b.id)
    } else result[status]++
  }
  return result
}
