import { isStoredFact, wordFact, type StoredFact } from '$lib/i18n/stored-fact'
import type { Locale } from '$lib/paraglide/runtime'
import { memberReaderLocale } from '$lib/server/i18n/stored-for-reader'
import type { DecisionKindView, DecisionLogEntry, DecisionQuestionView, DecisionsPort } from '$lib/kernel/decision-tools'
import { KernelError } from '$lib/kernel/errors'
import type { DecisionKindCatalog } from './kind'
import { LABELLABLE_OUTCOMES, type DecisionRecord, type DecisionStore, type KindCounts } from './store'

/**
 * The decisions.* tools over the decision log and the declared kinds (CB2): kinds with their
 * agreement, the log as the reader may see it, a person's open questions and their answer.
 */

const emptyCounts = (kind: string): KindCounts => ({
  kind,
  total: 0,
  judgeCompared: 0,
  judgeAgreed: 0,
  humanCompared: 0,
  humanAgreed: 0,
  compared: 0,
  agreed: 0,
  clefErrors: 0,
  openQuestions: 0,
  costUsd: 0,
})

/** The declared kinds with their counts, then any kind the log still holds rows of but code no longer declares. */
export function kindViews(catalog: DecisionKindCatalog, counts: readonly KindCounts[]): DecisionKindView[] {
  const byKind = new Map(counts.map((c) => [c.kind, c]))
  const view = (c: KindCounts, k: ReturnType<DecisionKindCatalog['get']>): DecisionKindView => {
    const { kind: _kind, ...rest } = c
    return {
      id: c.kind,
      module: k?.module ?? c.kind.split('.')[0]!,
      title: k?.title ?? c.kind,
      declared: k !== undefined,
      status: k?.status ?? null,
      choices: k ? [...k.choices] : [],
      lowConfidence: k?.lowConfidence ?? null,
      ...rest,
      jevErrors: c.clefErrors,
      agreement: c.compared > 0 ? c.agreed / c.compared : null,
    }
  }
  const declared = catalog.list().map((k) => view(byKind.get(k.id) ?? emptyCounts(k.id), k))
  const undeclared = counts.filter((c) => catalog.get(c.kind) === undefined).map((c) => view(c, undefined))
  return [...declared, ...undeclared]
}

export function logEntry(r: DecisionRecord): DecisionLogEntry {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    outcome: r.outcome,
    input: r.input,
    clefChoice: r.clefChoice,
    clefConfidence: r.clefConfidence,
    clefDistribution: r.clefDistribution,
    clefError: r.clefError,
    jevChoice: r.clefChoice,
    jevConfidence: r.clefConfidence,
    jevDistribution: r.clefDistribution,
    jevError: r.clefError,
    model: r.model,
    costUsd: r.costUsd,
    judgeChoice: r.judgeChoice,
    usedChoice: r.usedChoice,
    usedSource: r.usedSource,
    subjectUserId: r.subjectUserId,
    requestedBy: r.requestedBy,
    askUserId: r.askUserId,
    question: r.question,
    humanChoice: r.humanChoice,
    labelledBy: r.labelledBy,
    labelledAt: r.labelledAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }
}

/** The choices a per-call kind offered for this decision (decide() logs them as `offered`). */
function offeredChoices(input: unknown): readonly string[] {
  const offered = (input as { offered?: unknown } | null)?.offered
  return Array.isArray(offered) ? offered.filter((c): c is string => typeof c === 'string') : []
}

/**
 * A person's open questions whose kind is still declared with someone to ask (the buttons come from the kind).
 * A question stored as a fact, and labels declared as facts, are worded in the asked person's language
 * (looked up only then); an older row keeps its stored English text.
 */
export async function openQuestions(
  store: DecisionStore,
  catalog: DecisionKindCatalog,
  userId: string,
  localeOf: (userId: string) => Promise<Locale> = memberReaderLocale,
): Promise<DecisionQuestionView[]> {
  const rows = await store.openQuestions(userId)
  let locale: Locale | undefined
  const word = async (f: StoredFact) => wordFact(f, (locale ??= await localeOf(userId)))
  const out: DecisionQuestionView[] = []
  for (const r of rows) {
    const kind = catalog.get(r.kind)
    if (!kind?.ask || r.question === null) continue
    const ask = kind.ask
    const question = isStoredFact(r.questionFact) ? await word(r.questionFact) : r.question
    const choices = []
    for (const choice of kind.choices) {
      const labelFact = ask.labelFacts?.[choice]
      choices.push({ choice, label: labelFact ? await word(labelFact) : ask.labels[choice]! })
    }
    out.push({ id: r.id, kind: r.kind, title: kind.title, question, choices, askedAt: r.createdAt.toISOString() })
  }
  return out
}

/** The person asked answers their open question from its closed set; the answer is the human label. */
export async function answerQuestion(
  store: DecisionStore,
  catalog: DecisionKindCatalog,
  input: { userId: string; decisionId: string; choice: string; now: Date },
): Promise<{ decisionId: string; kind: string; choice: string }> {
  const row = await store.get(input.decisionId)
  if (!row || row.outcome !== 'pending' || row.askUserId !== input.userId) {
    throw new KernelError('invalid_input', `You have no decision question ${input.decisionId}.`)
  }
  if (row.humanChoice !== null) throw new KernelError('invalid_input', 'This question was already answered.')
  const kind = catalog.get(row.kind)
  if (!kind) throw new KernelError('invalid_input', `This question’s kind (${row.kind}) is no longer declared, so it can’t be answered.`)
  if (!(kind.choices as readonly string[]).includes(input.choice)) {
    throw new KernelError('invalid_input', `“${input.choice}” is not an answer to this question; it is one of ${kind.choices.join(', ')}.`)
  }
  if (!(await store.label(row.id, input.choice, input.userId, input.now))) {
    throw new KernelError('invalid_input', 'This question was already answered.')
  }
  return { decisionId: row.id, kind: row.kind, choice: input.choice }
}

/**
 * A person labels a decision that asked no one (a shadow observation, or one Clef or the current
 * judge decided) with a choice from its kind's closed set: the human answer agreement is
 * measured against (decisions.kinds). It never changes what was acted on.
 */
export async function labelDecision(
  store: DecisionStore,
  catalog: DecisionKindCatalog,
  input: { userId: string; decisionId: string; choice: string; now: Date },
): Promise<{ decisionId: string; kind: string; choice: string }> {
  const row = await store.get(input.decisionId)
  if (!row) throw new KernelError('invalid_input', `There is no decision ${input.decisionId}.`)
  if (!(LABELLABLE_OUTCOMES as readonly string[]).includes(row.outcome)) {
    throw new KernelError(
      'invalid_input',
      row.outcome === 'pending' ? 'This decision is a question for a person: answer it with decisions.answer.' : 'A failed decision has no answer to label.',
    )
  }
  const kind = catalog.get(row.kind)
  if (!kind) throw new KernelError('invalid_input', `This decision’s kind (${row.kind}) is no longer declared, so it can’t be labelled.`)
  const allowed = kind.offer ? offeredChoices(row.input) : (kind.choices as readonly string[])
  if (!allowed.includes(input.choice)) {
    throw new KernelError('invalid_input', `“${input.choice}” is not an answer for ${row.kind}; it is one of ${allowed.join(', ')}.`)
  }
  if (!(await store.labelDecision(row.id, input.choice, input.userId, input.now))) {
    throw new KernelError('invalid_input', `There is no decision ${input.decisionId} to label.`)
  }
  return { decisionId: row.id, kind: row.kind, choice: input.choice }
}

export function decisionsPort(store: DecisionStore, catalog: DecisionKindCatalog, now: () => Date = () => new Date()): DecisionsPort {
  return {
    kinds: async () => kindViews(catalog, await store.kindCounts()),
    log: async ({ kind, subjectUserId, limit, readerId }) =>
      (await store.recent({ ...(kind ? { kind } : {}), ...(subjectUserId ? { subjectUserId } : {}), readerId, limit })).map(logEntry),
    questions: (userId) => openQuestions(store, catalog, userId),
    answer: (userId, decisionId, choice) => answerQuestion(store, catalog, { userId, decisionId, choice, now: now() }),
    label: (userId, decisionId, choice) => labelDecision(store, catalog, { userId, decisionId, choice, now: now() }),
  }
}
