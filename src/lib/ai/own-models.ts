import type { ModelSlot } from '$lib/server/llm/model-pool'

/**
 * The models of a company's own AI provider (bring your own key). Which model fills a category is the
 * company's choice (owner, 2026-12-22): any model its provider serves, as long as every category has one.
 */
export type OwnModel = {
  id: string
  /** The categories the provider itself lists the model under; null when its list does not say. */
  kinds: ModelSlot[] | null
  /** The voices the provider lists for a speech model; null = it speaks in its own voice and takes none. */
  voices: string[] | null
  /** False for a model the provider serves only through an API of its own, not as a chat model. */
  chat: boolean
}

/** The categories a company fills, in the order they are asked. */
export const OWN_MODEL_SLOTS = ['chat', 'decision', 'embedding', 'stt', 'tts'] as const satisfies readonly ModelSlot[]

/**
 * The models to offer for a category: the ones the provider lists under it, and every model it says
 * nothing about. Decisions: decision models first, then chat models, which can answer them too.
 */
export function modelsForSlot(models: readonly OwnModel[], slot: ModelSlot): OwnModel[] {
  const own = models.filter((m) => (m.kinds === null ? slot !== 'chat' || m.chat : m.kinds.includes(slot)))
  if (slot !== 'decision') return own
  return [...own, ...models.filter((m) => m.kinds !== null && !m.kinds.includes('decision') && m.kinds.includes('chat'))]
}
