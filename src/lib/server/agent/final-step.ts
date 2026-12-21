import type { BudgetEnd } from '$lib/chat/chat-stream-types'
import type { CapturedTrace } from '$lib/server/activity/trace-context'
import type { AssistantMessage } from './pi-durable'

/**
 * A question's last model step (question-budget.ts), kept free of the cost reads so the model
 * adapter (gateway-model.ts) can import it: why the question ends, and the harness note it gets.
 */
export type FinalStep = { reason: BudgetEnd; note: string }

/**
 * The questions that took their last step, keyed by the trace's own token counter (the one object
 * every capture of a turn's trace shares, trace-context.ts): the chat reads it after the turn to
 * mark the reply as ended at its budget (wish 8571682b). A WeakMap, so a settled question's mark
 * goes with its trace.
 */
const questionEnds = new WeakMap<object, BudgetEnd>()

/** Record that this trace's question took its last step, and why. */
export function markQuestionEnded(trace: Pick<CapturedTrace, 'counter'>, reason: BudgetEnd): void {
  questionEnds.set(trace.counter, reason)
}

/** Why this trace's question ended at its budget; null: it did not (it answered within it). */
export function questionEndOf(trace: Pick<CapturedTrace, 'counter'>): BudgetEnd | null {
  return questionEnds.get(trace.counter) ?? null
}

/**
 * The answer of a question's last step: a tool call the model returned although none was offered
 * is dropped (the question's budget is a hard ceiling — no further step may follow).
 */
export function finalStepAnswer(message: AssistantMessage): AssistantMessage {
  if (!message.content.some((block) => block.type === 'toolCall')) return message
  return {
    ...message,
    content: message.content.filter((block) => block.type !== 'toolCall'),
    stopReason: message.stopReason === 'toolUse' ? 'stop' : message.stopReason,
  }
}
