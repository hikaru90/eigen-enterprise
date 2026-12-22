import { criteriaFor, type DecisionKind, type DecisionStatus } from './kind'
import { createHash } from 'node:crypto'
import { llmDecide } from '$lib/server/llm/llm-decide'
import { redactForLog } from '$lib/server/observability/redact-for-log'
import { liveDecisionStore, type DecisionStore, type NewDecision } from './store'

/**
 * decide(): one decision of a declared kind (plan/phase-company-brain.md §5, CB2).
 *
 * - **shadow, with a current judge:** Clef and the current judge run side by side; both answers
 *   are logged and the caller gets the **current judge's** answer. A Clef failure is logged and
 *   changes nothing for the caller; a judge failure fails the call (that is today's behaviour).
 * - **shadow, no current judge** (new behaviour, e.g. a co-worker reacting to an event): Clef's
 *   answer is logged and the result is `observed` with `act: false` — there is no choice to act
 *   on. The caller must say so with `judge: { none: true }`; there is no implicit default.
 * - **enforced:** Clef's answer is used and the current judge does not run. Below the kind's
 *   `lowConfidence` a "Needs you" question goes to the person `ask.who` names and the result is
 *   `pending` instead of a guess. The caller re-asks later (the same input finds its question):
 *   still open → the same `pending`; answered → the person's choice (`source: 'human'`), with no
 *   new Clef call. Any Clef failure fails the call (no fallback), logged as `failed`.
 *
 * Every decision is one decision_log row; the Clef call's cost is on `requestedBy` (llmDecide).
 *
 * decideMany(): many inputs of one kind about ONE state in ONE Clef call (the kind declares
 * `batch`: the shared state and each input's own question context) — e.g. one channel message
 * and one question per co-worker it may be for. Each input still gets its own decision_log row
 * and its own result, with exactly decide()'s semantics per status; the call's cost is split
 * evenly over the rows it answered (so the per-kind cost sum stays the call's cost).
 */

export type Judge<C extends string> =
  /** Today's judge for this decision (a chat model's verdict, a rule …): its answer from the closed set. */
  | { current: () => Promise<C> }
  /** No current judge: a new behaviour. In shadow nothing is acted on. */
  | { none: true }

export type DecideOptions<C extends string> = {
  /** The principal the decision is made for: the Clef call's cost and the daily cap are on this id. */
  requestedBy: string
  /** The person the decision is about, if any (who may read it in the log). */
  subjectUserId?: string | null
  judge: Judge<C>
}

export type ClefView<C extends string> = { choice: C; confidence: number; distribution: Record<string, number> }

type Base = { kind: string; status: DecisionStatus; decisionId: string }

export type DecisionResult<C extends string> =
  | (Base & {
      outcome: 'decided'
      choice: C
      /** Clef's confidence when its answer is used; null for the current judge's or a person's answer. */
      confidence: number | null
      distribution: Record<string, number> | null
      source: 'jev' | 'current_judge' | 'human'
      clef: ClefView<C> | null
    })
  | (Base & { outcome: 'pending'; pending: true; questionId: string })
  | (Base & {
      outcome: 'observed'
      act: false
      clef: ClefView<C> | null
      /** Why Clef gave no answer (the decision log's clefError, e.g. a timeout); set only when clef is null. */
      clefError?: string
    })

export type DecideDeps = {
  ask: typeof llmDecide
  store: DecisionStore
}

export const liveDecideDeps = (): DecideDeps => ({ ask: llmDecide, store: liveDecisionStore })

const QUESTION_ID = 'decision'

/** Canonical JSON (sorted keys) of the input, hashed: the same input → the same digest. */
export function inputDigest(input: unknown): string {
  const canonical = JSON.stringify(input, (_key, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  )
  return createHash('sha256').update(canonical ?? 'undefined').digest('hex')
}

function assertInSet<C extends string>(
  kind: { id: string; choices: readonly C[] },
  choice: string,
  who: string,
  offered: readonly string[] = kind.choices,
): asserts choice is C {
  if (!offered.includes(choice)) {
    throw new Error(`${who} answered "${choice}" for ${kind.id}, which is not one of ${offered.join(', ')}.`)
  }
}

type ClefOutcome<C extends string> =
  | { ok: true; clef: ClefView<C>; model: string; costUsd: number; durationMs: number }
  | { ok: false; error: unknown }

async function askClef<I, C extends string>(kind: DecisionKind<I, C>, input: I, requestedBy: string, deps: DecideDeps): Promise<ClefOutcome<C>> {
  try {
    const criteria = criteriaFor(kind, input)
    const result = await deps.ask({
      userId: requestedBy,
      state: kind.state(input),
      questions: { [QUESTION_ID]: { instructions: kind.instructions, criteria } },
      task: kind.task ?? 'decisions.judge',
      kindId: kind.id,
    })
    const answer = result.answers[QUESTION_ID]!
    // llmDecide already refuses an out-of-set answer; this narrows the type.
    assertInSet(kind, answer.choice, 'Clef', Object.keys(criteria))
    return { ok: true, clef: { choice: answer.choice, confidence: answer.confidence, distribution: answer.distribution }, model: result.model, costUsd: result.costUsd, durationMs: result.durationMs }
  } catch (error) {
    return { ok: false, error }
  }
}

const questionId = (n: number) => `q${n}`

/**
 * Most questions sent in one Clef request (wish 9c014cdd): a larger batch is split into
 * chunks of this size, asked in parallel, so no single request grows past its timeout.
 */
export const MAX_QUESTIONS_PER_REQUEST = 8

/** Many inputs of a batch kind in chunks of MAX_QUESTIONS_PER_REQUEST, in parallel; outcomes in input order. */
async function askClefMany<I, C extends string>(
  kind: DecisionKind<I, C>,
  batch: NonNullable<DecisionKind<I, C>['batch']>,
  state: string,
  inputs: readonly I[],
  requestedBy: string,
  deps: DecideDeps,
): Promise<ClefOutcome<C>[]> {
  const chunks: I[][] = []
  for (let i = 0; i < inputs.length; i += MAX_QUESTIONS_PER_REQUEST) chunks.push(inputs.slice(i, i + MAX_QUESTIONS_PER_REQUEST))
  const outcomes = await Promise.all(chunks.map((chunk) => askClefChunk(kind, batch, state, chunk, requestedBy, deps)))
  return outcomes.flat()
}

/** One Clef call for a chunk of inputs: one outcome per input (they fail together). */
async function askClefChunk<I, C extends string>(
  kind: DecisionKind<I, C>,
  batch: NonNullable<DecisionKind<I, C>['batch']>,
  state: string,
  inputs: readonly I[],
  requestedBy: string,
  deps: DecideDeps,
): Promise<ClefOutcome<C>[]> {
  try {
    const result = await deps.ask({
      userId: requestedBy,
      state,
      questions: Object.fromEntries(
        inputs.map((input, n) => [questionId(n), { instructions: `${kind.instructions}\n\n${batch.question(input)}`, criteria: kind.criteria }]),
      ),
      task: kind.task ?? 'decisions.judge',
      kindId: kind.id,
    })
    const share = result.costUsd / inputs.length
    return inputs.map((_input, n) => {
      const answer = result.answers[questionId(n)]
      if (!answer) throw new Error(`Clef gave no answer to ${questionId(n)} of ${kind.id}.`)
      assertInSet(kind, answer.choice, 'Clef')
      return {
        ok: true as const,
        clef: { choice: answer.choice, confidence: answer.confidence, distribution: answer.distribution },
        model: result.model,
        costUsd: share,
        durationMs: result.durationMs,
      }
    })
  } catch (error) {
    return inputs.map(() => ({ ok: false as const, error }))
  }
}

const message = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err))

type Who = { requestedBy: string; subjectUserId: string | null }

function newRow<I, C extends string>(kind: DecisionKind<I, C>, input: I, digest: string, who: Who, clef: ClefOutcome<C>): NewDecision {
  return {
    kind: kind.id,
    module: kind.module,
    status: kind.status,
    outcome: 'decided',
    inputDigest: digest,
    // A kind that offers its choices per call keeps the offered keys: a label must be one of them.
    input: {
      ...(redactForLog(kind.logInput(input)) as Record<string, unknown>),
      ...(kind.offer ? { offered: Object.keys(criteriaFor(kind, input)) } : {}),
    },
    clefChoice: clef.ok ? clef.clef.choice : null,
    clefConfidence: clef.ok ? clef.clef.confidence : null,
    clefDistribution: clef.ok ? clef.clef.distribution : null,
    clefError: clef.ok ? null : message(clef.error),
    model: clef.ok ? clef.model : null,
    costUsd: clef.ok ? clef.costUsd : null,
    durationMs: clef.ok ? clef.durationMs : null,
    judgeChoice: null,
    usedChoice: null,
    usedSource: null,
    subjectUserId: who.subjectUserId,
    requestedBy: who.requestedBy,
    askUserId: null,
    question: null,
  }
}

/** An enforced kind's earlier question for this input: still open → pending; answered → the person's choice. */
async function earlierQuestion<I, C extends string>(kind: DecisionKind<I, C>, digest: string, deps: DecideDeps): Promise<DecisionResult<C> | null> {
  if (kind.status !== 'enforced') return null
  const asked = await deps.store.latestQuestion(kind.id, digest)
  if (!asked) return null
  const base = { kind: kind.id, status: kind.status }
  if (asked.humanChoice === null) return { ...base, outcome: 'pending', pending: true, questionId: asked.id, decisionId: asked.id }
  assertInSet(kind, asked.humanChoice, 'The person')
  return { ...base, outcome: 'decided', choice: asked.humanChoice, confidence: null, distribution: null, source: 'human', clef: null, decisionId: asked.id }
}

/** Logs one decision from Clef's outcome (beside the current judge's answer in shadow) and returns its result. */
async function settle<I, C extends string>(
  kind: DecisionKind<I, C>,
  input: I,
  digest: string,
  who: Who,
  clef: ClefOutcome<C>,
  judged: { none: true } | { choice: C },
  deps: DecideDeps,
): Promise<DecisionResult<C>> {
  const base = { kind: kind.id, status: kind.status }
  const row = newRow(kind, input, digest, who, clef)

  if (kind.status === 'shadow') {
    if ('none' in judged) {
      if (!clef.ok) console.error(`[decisions] ${kind.id} (shadow): Clef gave no answer`, message(clef.error))
      const decisionId = await deps.store.insert({ ...row, outcome: 'observed' })
      return clef.ok
        ? { ...base, outcome: 'observed', act: false, clef: clef.clef, decisionId }
        : { ...base, outcome: 'observed', act: false, clef: null, clefError: message(clef.error), decisionId }
    }
    assertInSet(kind, judged.choice, 'The current judge')
    if (!clef.ok) console.error(`[decisions] ${kind.id} (shadow): Clef gave no answer; the current judge's stands`, message(clef.error))
    const decisionId = await deps.store.insert({ ...row, judgeChoice: judged.choice, usedChoice: judged.choice, usedSource: 'current_judge' })
    return { ...base, outcome: 'decided', choice: judged.choice, confidence: null, distribution: null, source: 'current_judge', clef: clef.ok ? clef.clef : null, decisionId }
  }

  if (!clef.ok) {
    await deps.store.insert({ ...row, outcome: 'failed' })
    throw clef.error
  }
  if (clef.clef.confidence < kind.lowConfidence) {
    const askUserId = kind.ask!.who(input)
    if (!askUserId) {
      await deps.store.insert({ ...row, outcome: 'failed', clefError: 'no one to ask' })
      throw new Error(`${kind.id}: Clef is unsure (${clef.clef.confidence}) and there is no one to ask.`)
    }
    const decisionId = await deps.store.insert({ ...row, outcome: 'pending', askUserId, question: kind.ask!.question(input), questionFact: kind.ask!.questionFact?.(input) ?? null })
    return { ...base, outcome: 'pending', pending: true, questionId: decisionId, decisionId }
  }
  const decisionId = await deps.store.insert({ ...row, usedChoice: clef.clef.choice, usedSource: 'jev' })
  return { ...base, outcome: 'decided', choice: clef.clef.choice, confidence: clef.clef.confidence, distribution: clef.clef.distribution, source: 'jev', clef: clef.clef, decisionId }
}

export async function decide<I, C extends string>(
  kind: DecisionKind<I, C>,
  input: I,
  opts: DecideOptions<C>,
  deps: DecideDeps = liveDecideDeps(),
): Promise<DecisionResult<C>> {
  const digest = inputDigest(input)
  const earlier = await earlierQuestion(kind, digest, deps)
  if (earlier) return earlier
  const who: Who = { requestedBy: opts.requestedBy, subjectUserId: opts.subjectUserId ?? null }

  if (kind.status === 'shadow' && 'current' in opts.judge) {
    const [judged, clef] = await Promise.all([opts.judge.current(), askClef(kind, input, opts.requestedBy, deps)])
    return settle(kind, input, digest, who, clef, { choice: judged }, deps)
  }
  // Shadow with no current judge, or enforced (the current judge does not run).
  return settle(kind, input, digest, who, await askClef(kind, input, opts.requestedBy, deps), { none: true }, deps)
}

export type DecideManyItem<I> = {
  input: I
  /** The person or co-worker this item's decision is about (who may read it in the log). */
  subjectUserId?: string | null
}

export type DecideManyOptions<I, C extends string> = {
  /** The principal the one call is made for: its cost and the daily cap are on this id. */
  requestedBy: string
  /** None (a new behaviour), or today's judge, asked per item (shadow only, like decide). */
  judge: { none: true } | { current: (input: I) => Promise<C> }
}

/**
 * Many inputs of a batch kind about one state, in one Clef call: one result per item, in order,
 * each logged as its own decision exactly as decide() would. An enforced item with an earlier
 * question is answered from it and left out of the call. An enforced Clef failure logs every
 * asked item as failed and fails the call; any other per-item failure (no one to ask) fails the
 * call loud after every item's row was written.
 */
export async function decideMany<I, C extends string>(
  kind: DecisionKind<I, C>,
  items: readonly DecideManyItem<I>[],
  opts: DecideManyOptions<I, C>,
  deps: DecideDeps = liveDecideDeps(),
): Promise<DecisionResult<C>[]> {
  if (items.length === 0) throw new Error(`decideMany(${kind.id}) needs at least one item.`)
  const batch = kind.batch
  if (!batch) throw new Error(`Decision kind "${kind.id}" declares no batch (a shared state and a per-input question); decide it one input at a time.`)
  const state = batch.state(items[0]!.input)
  if (items.some((it) => batch.state(it.input) !== state)) throw new Error(`decideMany(${kind.id}): every item must be about one state.`)

  const digests = items.map((it) => inputDigest(it.input))
  const results: (DecisionResult<C> | null)[] = await Promise.all(digests.map((d) => earlierQuestion(kind, d, deps)))
  const open = items.map((_it, n) => n).filter((n) => results[n] === null)
  if (open.length === 0) return results as DecisionResult<C>[]

  const judge = kind.status === 'shadow' && 'current' in opts.judge ? opts.judge.current : null
  const [judged, asked] = await Promise.all([
    judge ? Promise.all(open.map((n) => judge(items[n]!.input))) : Promise.resolve(null),
    askClefMany(kind, batch, state, open.map((n) => items[n]!.input), opts.requestedBy, deps),
  ])

  let failure: unknown = null
  for (const [k, n] of open.entries()) {
    const who: Who = { requestedBy: opts.requestedBy, subjectUserId: items[n]!.subjectUserId ?? null }
    try {
      results[n] = await settle(kind, items[n]!.input, digests[n]!, who, asked[k]!, judged ? { choice: judged[k]! } : { none: true }, deps)
    } catch (err) {
      failure ??= err
    }
  }
  if (failure !== null) throw failure
  return results as DecisionResult<C>[]
}
