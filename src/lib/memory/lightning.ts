/**
 * Lightning questions (wishes 2026-12-03 stream M, ported from eigenMesh "Now"), client-safe:
 * one quick question at a time about the person's own pile, answered in one tap. The card's
 * kind and target are structure (which item, which state); the model only writes the words.
 *
 *   do       an open task inside a project            → done · not_now
 *   sort     an open task in no project ("loose")     → done · drop · keep · not_now
 *   unblock  an active project with no open task and  → yes (the suggested step becomes its
 *            no next action                               next action) · someday · finished · not_now
 */

export const LIGHTNING_KINDS = ['do', 'sort', 'unblock'] as const
export type LightningKind = (typeof LIGHTNING_KINDS)[number]

export const LIGHTNING_ANSWERS = {
  do: ['done', 'not_now'],
  sort: ['done', 'drop', 'keep', 'not_now'],
  unblock: ['yes', 'someday', 'finished', 'not_now'],
} as const satisfies Record<LightningKind, readonly string[]>

export const LIGHTNING_ALL_ANSWERS = ['done', 'drop', 'keep', 'not_now', 'yes', 'someday', 'finished'] as const
export type LightningAnswer = (typeof LIGHTNING_ALL_ANSWERS)[number]

/** Up to this many cards per deck (one model call), at most this many decks per UTC day. */
export const LIGHTNING_DECK_MAX_CARDS = 12
export const LIGHTNING_DECKS_PER_DAY = 3

export type LightningCardView = {
  id: string
  kind: LightningKind
  /** The question / instruction, in the person's language (model-written). */
  text: string
  /** One reason line (model-written, from the listed facts only). */
  why: string
  /** unblock only: the next step the brain suggests (model-written); null otherwise. */
  suggestedStep: string | null
  answers: LightningAnswer[]
  task: { thoughtId: string; title: string } | null
  project: { id: string; label: string } | null
}

/** memory.lightning_next / memory.lightning_answer output. */
export type LightningView =
  | { state: 'card'; card: LightningCardView; remaining: number }
  | { state: 'clear' }
  | { state: 'limit' }

export function isLightningAnswerFor(kind: LightningKind, answer: string): answer is LightningAnswer {
  return (LIGHTNING_ANSWERS[kind] as readonly string[]).includes(answer)
}
