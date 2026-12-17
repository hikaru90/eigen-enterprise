import { LlmNotConfiguredError } from './errors'
import { ModelNotInPoolError, ModelNotServedError, type ModelSlot } from './model-pool'
import { resolveSlot } from './slots'

/**
 * Whether the company's AI slots resolve right now (official modules: ctx.aiReadiness). Each slot runs
 * the same resolution a model call would (slots.ts: source, endpoint, key, pool pick; the endpoint's
 * model list is read, nothing is sent to a model). A configuration gap (LlmNotConfiguredError, a model
 * that left the pool or is not served) becomes that slot's problem with its own sentence; anything else
 * (the database, the endpoint's list unreadable) is thrown, never reported as "not ready".
 * Like a first call, resolving `embedding` pins the install's embedding model when none is pinned yet.
 */
export async function aiReadiness(
  slots: readonly ModelSlot[],
  deps: { resolve: (slot: ModelSlot) => Promise<unknown> } = { resolve: (slot) => resolveSlot(slot, null) },
): Promise<{ ready: boolean; problems: Array<{ slot: ModelSlot; message: string }> }> {
  const problems: Array<{ slot: ModelSlot; message: string }> = []
  for (const slot of slots) {
    try {
      await deps.resolve(slot)
    } catch (err) {
      if (err instanceof LlmNotConfiguredError || err instanceof ModelNotInPoolError || err instanceof ModelNotServedError)
        problems.push({ slot, message: err.message })
      else throw err
    }
  }
  return { ready: problems.length === 0, problems }
}
