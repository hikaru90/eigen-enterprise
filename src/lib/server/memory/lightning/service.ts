import type { LightningCardWords } from './deck'
import { KernelError } from '$lib/kernel/errors'
import {
  LIGHTNING_ANSWERS,
  LIGHTNING_DECKS_PER_DAY,
  isLightningAnswerFor,
  type LightningAnswer,
  type LightningCardView,
  type LightningKind,
  type LightningView,
} from '$lib/memory/lightning'
import { planLightningDeck, type LightningPlanItem, type LightningProjectCandidate, type LightningTaskCandidate } from './plan'

/**
 * Lightning questions (eigenMesh "Now", NOW-2/4/7): serve the person's current card, writing a
 * deck when none is pending (≤ 3 decks per UTC day), and apply a one-tap answer through the
 * existing Memory writes, then serve the next card. A pending card whose target changed
 * elsewhere is marked superseded (a state check, no model).
 */

export type StoredLightningCard = {
  id: string
  day: string
  deckNumber: number
  position: number
  kind: LightningKind
  targetThoughtId: string | null
  targetProjectEntityId: string | null
  words: LightningCardWords
  status: 'pending' | 'answered' | 'superseded' | 'expired'
  /** Display facts captured when the deck was written. */
  task: { thoughtId: string; title: string } | null
  project: { id: string; label: string } | null
}

export type LightningPile = {
  /** The person's open, undated tasks. */
  tasks: LightningTaskCandidate[]
  /** Active, non-system projects with no open task and no next action. */
  stuckProjects: LightningProjectCandidate[]
}

export type LightningStore = {
  loadPile(userId: string): Promise<LightningPile>
  /** Thought / project ids with hidden_until after `now`. */
  hiddenTargets(userId: string, now: Date): Promise<Set<string>>
  /** Pending cards, deck then position order; older days are expired first. */
  pendingCards(userId: string, day: string): Promise<StoredLightningCard[]>
  decksWritten(userId: string, day: string): Promise<number>
  /** Inserts a deck; returns false when another writer took this deck number first. */
  insertDeck(userId: string, day: string, deckNumber: number, cards: Array<Omit<StoredLightningCard, 'id' | 'status' | 'day' | 'deckNumber'>>): Promise<boolean>
  getCard(userId: string, cardId: string): Promise<StoredLightningCard | null>
  markSuperseded(userId: string, cardId: string): Promise<void>
  /** Marks the card answered only while pending; returns false when it no longer was (double tap). */
  markAnswered(userId: string, cardId: string, answer: LightningAnswer, hiddenUntil: Date | null, now: Date): Promise<boolean>
  writeDeckWords(userId: string, plan: readonly LightningPlanItem[], now: Date): Promise<Map<string, LightningCardWords>>
  // Memory writes (existing functions).
  setThoughtStatus(userId: string, thoughtId: string, status: 'completed' | 'archived'): Promise<void>
  addNextAction(userId: string, projectEntityId: string, text: string): Promise<void>
  setProjectStatus(userId: string, projectEntityId: string, status: 'someday' | 'completed'): Promise<void>
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const DAY_MS = 86_400_000

function nextUtcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) + DAY_MS)
}

function cardView(card: StoredLightningCard): LightningCardView {
  return {
    id: card.id,
    kind: card.kind,
    text: card.words.text,
    why: card.words.why,
    suggestedStep: card.words.suggestedStep,
    answers: [...LIGHTNING_ANSWERS[card.kind]],
    task: card.task,
    project: card.project,
  }
}

/** Is the card's target still in the state that made the card? */
function stillValid(card: StoredLightningCard, pile: LightningPile): boolean {
  if (card.kind === 'unblock') return pile.stuckProjects.some((p) => p.id === card.targetProjectEntityId)
  const task = pile.tasks.find((t) => t.thoughtId === card.targetThoughtId)
  if (!task) return false
  return card.kind === 'do' ? task.project !== null : task.project === null
}

/** The first pending card whose target still stands; the ones before it are superseded. */
async function servePending(userId: string, store: LightningStore, day: string, pile: LightningPile): Promise<LightningView | null> {
  const pending = await store.pendingCards(userId, day)
  for (const [index, card] of pending.entries()) {
    if (stillValid(card, pile)) return { state: 'card', card: cardView(card), remaining: pending.length - index - 1 }
    await store.markSuperseded(userId, card.id)
  }
  return null
}

/** What can be said without a model call, or the deck that has to be written first. */
async function withoutWriting(
  userId: string,
  store: LightningStore,
  now: Date,
): Promise<{ view: LightningView } | { pile: LightningPile; plan: LightningPlanItem[]; written: number }> {
  const day = isoDay(now)
  const pile = await store.loadPile(userId)
  const served = await servePending(userId, store, day, pile)
  if (served) return { view: served }
  const written = await store.decksWritten(userId, day)
  if (written >= LIGHTNING_DECKS_PER_DAY) return { view: { state: 'limit' } }
  const plan = planLightningDeck({ ...pile, hidden: await store.hiddenTargets(userId, now) })
  return plan.length === 0 ? { view: { state: 'clear' } } : { pile, plan, written }
}

/** The current card as it stands, never writing a deck: null = the next questions are yet to be written (one AI call, lightningNext). */
export async function lightningWritten(userId: string, store: LightningStore, now: Date = new Date()): Promise<LightningView | null> {
  const found = await withoutWriting(userId, store, now)
  return 'view' in found ? found.view : null
}

export async function lightningNext(userId: string, store: LightningStore, now: Date = new Date()): Promise<LightningView> {
  const found = await withoutWriting(userId, store, now)
  if ('view' in found) return found.view
  const { pile, plan, written } = found
  const day = isoDay(now)

  const words = await store.writeDeckWords(userId, plan, now)
  await store.insertDeck(
    userId,
    day,
    written + 1,
    plan.map((item, position) => ({
      position,
      kind: item.kind,
      targetThoughtId: item.kind === 'unblock' ? null : item.task.thoughtId,
      targetProjectEntityId: item.kind === 'unblock' ? item.project.id : item.task.project?.id ?? null,
      words: words.get(item.ref)!,
      task: item.kind === 'unblock' ? null : { thoughtId: item.task.thoughtId, title: item.task.title },
      project: item.kind === 'unblock' ? { id: item.project.id, label: item.project.label } : item.task.project,
    })),
  )
  // Whether this writer or a concurrent one won the deck number, serve what is stored now.
  return (await servePending(userId, store, day, pile)) ?? { state: 'clear' }
}

export async function lightningAnswer(
  userId: string,
  input: { cardId: string; answer: string },
  store: LightningStore,
  now: Date = new Date(),
): Promise<LightningView> {
  const card = await store.getCard(userId, input.cardId)
  if (!card) throw new KernelError('data_not_found', 'That lightning question is not yours or no longer exists. Read memory.lightning_next for the current card.')
  if (card.status !== 'pending') throw new KernelError('data_conflict', 'That lightning question was already answered or replaced. Read memory.lightning_next for the current card.')
  if (!isLightningAnswerFor(card.kind, input.answer)) {
    throw new KernelError('invalid_input', `A ${card.kind} card takes one of: ${LIGHTNING_ANSWERS[card.kind].join(', ')}.`)
  }
  const answer = input.answer
  const hiddenUntil = answer === 'not_now' ? nextUtcMidnight(now) : answer === 'keep' ? new Date(now.getTime() + 30 * DAY_MS) : null
  // Claim the card first, so a double tap writes once.
  if (!(await store.markAnswered(userId, card.id, answer, hiddenUntil, now))) {
    throw new KernelError('data_conflict', 'That lightning question was already answered. Read memory.lightning_next for the current card.')
  }
  if (card.targetThoughtId && answer === 'done') await store.setThoughtStatus(userId, card.targetThoughtId, 'completed')
  if (card.targetThoughtId && answer === 'drop') await store.setThoughtStatus(userId, card.targetThoughtId, 'archived')
  if (card.kind === 'unblock' && card.targetProjectEntityId) {
    if (answer === 'yes') await store.addNextAction(userId, card.targetProjectEntityId, card.words.suggestedStep!)
    if (answer === 'someday') await store.setProjectStatus(userId, card.targetProjectEntityId, 'someday')
    if (answer === 'finished') await store.setProjectStatus(userId, card.targetProjectEntityId, 'completed')
  }
  return lightningNext(userId, store, now)
}
