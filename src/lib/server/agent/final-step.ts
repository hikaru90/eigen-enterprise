import type { AssistantMessage } from './pi-durable'

/**
 * A question's last model step (question-budget.ts), kept free of the cost reads so the model
 * adapter (gateway-model.ts) can import it: why the question ends, and the harness note it gets.
 */
export type FinalStep = { reason: 'steps' | 'cost'; note: string }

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
