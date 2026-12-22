import { KernelError } from '$lib/kernel/errors'
import type { LifecycleStatus } from '$lib/server/db/brain.schema'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * memory.thought_edit_intent: what a change request in plain words does to a thought — rewrite its
 * text, complete it, reopen it, archive it, or rewrite it and one of those. A closed set, so the
 * decision model (Clef) answers it (AGENTS.md, decision shape); the LLM is only asked afterwards,
 * and only to write the new text (apply-thought-edit.ts). It replaces the word lists that used to
 * recognise "mark as done" or "archive" (owner 2026-12-22).
 *
 * Enforced: there is no current judge to shadow once the word lists are gone. An unsure answer
 * neither guesses nor waits: the edit is refused with the plain ways to say it, and nothing is
 * changed — a thought is never archived on a guess. So the kind itself asks no one (threshold 0)
 * and the bar is EDIT_INTENT_SURE_FROM.
 */

export const THOUGHT_EDIT_INTENTS = [
  'edit_text',
  'complete',
  'reopen',
  'archive',
  'edit_and_complete',
  'edit_and_reopen',
  'edit_and_archive',
] as const
export type ThoughtEditIntent = (typeof THOUGHT_EDIT_INTENTS)[number]

/** Below this, the request is refused instead of guessed. */
export const EDIT_INTENT_SURE_FROM = 0.6

const STATE_CHARS = 4_000
const clip = (s: string) => (s.length > STATE_CHARS ? `${s.slice(0, STATE_CHARS)}\n…(truncated)` : s)

export type ThoughtEditIntentInput = { userId: string; currentText: string; editRequest: string }

export const memoryThoughtEditIntent = defineDecisionKind<ThoughtEditIntentInput, ThoughtEditIntent>({
  id: 'memory.thought_edit_intent',
  module: 'memory',
  title: 'What does this change request do to the note?',
  instructions:
    'A member asked, in their own words and language, to change one note in their memory. What does the request do: change the note’s text, set the note’s status (done, open again, or put away), or both? Any note can be completed, reopened or archived, whatever it is about. Judge the request, not the note’s text.',
  choices: THOUGHT_EDIT_INTENTS,
  criteria: {
    edit_text:
      'It only changes what the note says: a correction, a rewording, something added, or a part of the text removed ("delete the second sentence"). It says nothing about the note as a whole being done, open again or put away.',
    complete: 'It only says the note is done, finished or completed, possibly with a remark why. The text stays as it is.',
    reopen: 'It only says the note is open again or not done after all. The text stays as it is.',
    archive:
      'It only says the note as a whole is to go away: archive, dismiss, delete or remove it, or that it is irrelevant, outdated or no longer true. The text stays as it is.',
    edit_and_complete: 'It asks for a change of the text and also says the note is done.',
    edit_and_reopen: 'It asks for a change of the text and also says the note is open again.',
    edit_and_archive: 'It asks for a change of the text and also says the note as a whole is to be put away.',
  },
  status: 'enforced',
  task: 'memory.apply_thought_edit',
  lowConfidence: 0,
  state: (i) => ['# Change request', clip(i.editRequest), '# The note now', clip(i.currentText)].join('\n'),
  // Both are the person's private Memory: the log keeps only their lengths.
  logInput: (i) => ({ requestChars: i.editRequest.length, textChars: i.currentText.length }),
})

/** What the edit does: whether the text is rewritten, and the status it sets (null = keeps its own). */
export type ThoughtEditPlan = { changesText: boolean; status: LifecycleStatus | null }

const PLANS: Record<ThoughtEditIntent, ThoughtEditPlan> = {
  edit_text: { changesText: true, status: null },
  complete: { changesText: false, status: 'completed' },
  reopen: { changesText: false, status: 'open' },
  archive: { changesText: false, status: 'archived' },
  edit_and_complete: { changesText: true, status: 'completed' },
  edit_and_reopen: { changesText: true, status: 'open' },
  edit_and_archive: { changesText: true, status: 'archived' },
}

export type ThoughtEditIntentDeps = {
  /** The decision model through decide() (enforced): its answer, or a throw. */
  decide(input: ThoughtEditIntentInput): Promise<{ choice: ThoughtEditIntent; confidence: number }>
}

export const liveThoughtEditIntentDeps: ThoughtEditIntentDeps = {
  async decide(input) {
    const { decide } = await import('$lib/server/decisions/decide')
    const r = await decide(memoryThoughtEditIntent, input, {
      requestedBy: input.userId,
      subjectUserId: input.userId,
      judge: { none: true },
    })
    if (r.outcome !== 'decided' || r.confidence === null) {
      throw new Error(`memory.thought_edit_intent: the decision model gave no answer (${r.outcome}).`)
    }
    return { choice: r.choice, confidence: r.confidence }
  },
}

export async function resolveThoughtEditPlan(
  input: ThoughtEditIntentInput,
  deps: ThoughtEditIntentDeps = liveThoughtEditIntentDeps,
): Promise<ThoughtEditPlan> {
  if (!input.editRequest.trim()) throw new KernelError('invalid_input', 'Say what to change.')
  const { choice, confidence } = await deps.decide(input)
  if (confidence < EDIT_INTENT_SURE_FROM) {
    throw new KernelError(
      'invalid_input',
      'It is not clear whether this should change the text or complete, reopen or archive the thought, so nothing was changed. Say which one, or send the new text as it should read.',
    )
  }
  return PLANS[choice]
}
