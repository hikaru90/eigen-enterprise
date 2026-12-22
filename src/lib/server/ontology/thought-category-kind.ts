import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * memory.thought_category (wish bb238b3f): which of the person's thought categories a captured
 * thought is. A closed set — the person's own active ontology categories, offered per call —
 * so it is Clef's question (plan/phase-company-brain.md §5), not the LLM's.
 *
 * `task` is never offered: something the person wants remembered must not turn into a to-do.
 * A task exists only when it was asked for explicitly (memory.route_input → task,
 * memory.create_task, a category the person chose at capture).
 *
 * Enforced: there is no current judge to shadow once the LLM step is gone. Low confidence does
 * not ask — capture is asynchronous and the person corrects with memory.set_thought_category,
 * which labels this decision (the input-route pattern); the kind's threshold is 0.
 */

/** The category key that makes a thought a to-do (temporal-event-list.ts isTaskListItem). */
export const TASK_CATEGORY_KEY = 'task'

const STATE_CHARS = 4_000

export type ThoughtCategoryInput = {
  userId: string
  text: string
  /** The offered category keys with their criterion (name: definition). */
  offered: Record<string, string>
}

type CategoryKindRow = { key: string; name: string; definition?: string | null }

/** The choices Clef is offered: every active thought category but `task`, each with its definition. */
export function categoryOffer(kinds: readonly CategoryKindRow[]): Record<string, string> {
  const offer: Record<string, string> = {}
  for (const k of [...kinds].sort((a, b) => a.key.localeCompare(b.key))) {
    if (k.key === TASK_CATEGORY_KEY) continue
    const definition = k.definition?.trim()
    offer[k.key] = definition ? `${k.name}: ${definition}` : k.name
  }
  return offer
}

export const memoryThoughtCategory = defineDecisionKind<ThoughtCategoryInput, string>({
  id: 'memory.thought_category',
  module: 'memory',
  title: 'Which category is this note?',
  instructions:
    'A member wrote this into their company brain to keep. Which of their note categories fits it best? It is kept as information — none of the categories makes it a to-do.',
  choices: [],
  criteria: {},
  offer: (i) => i.offered,
  status: 'enforced',
  task: 'memory.thought_category',
  lowConfidence: 0,
  state: (i) => ['# Note', i.text.length > STATE_CHARS ? `${i.text.slice(0, STATE_CHARS)}\n…(truncated)` : i.text].join('\n'),
  // The note is the person's private Memory: the log keeps only its length (decide() adds the offered keys).
  logInput: (i) => ({ textChars: i.text.length }),
})
