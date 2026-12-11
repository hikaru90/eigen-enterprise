import { MEMORY_CAPTURE_TOOL, type ChatStreamEvent } from '$lib/chat/chat-stream-types'
import type { EngineSurfaceEvent } from '$lib/kernel/engine'

/**
 * What a chat turn saved to memory (wishes 128d641d, 390d1756): the brain's own
 * memory.capture_thought steps, and the proactive capture of the person's message
 * (src/lib/core-modules/memory/proactive-capture.ts) settled once the reply is done. Each save goes to the
 * chat as a `memory.saved` stream line (the composer's brain counts it, a toast shows the gist).
 *
 * The proactive side never breaks the turn: its failure is logged loud and the reply stands.
 */

/** A turn's proactive capture, already started alongside the reply (structural: the memory module's ProactiveCapture). */
export type TurnProactiveCapture = {
  settle(brainCaptured: boolean): Promise<{ thoughtId: string; gist: string } | null>
}

export type MemorySavedEvent = Extract<ChatStreamEvent, { type: 'memory.saved' }>

export function turnMemory(opts: {
  proactive: TurnProactiveCapture | null
  emit: (event: MemorySavedEvent) => void
  logTag: string
}) {
  /** tool.preview summaries by step, so a finished capture shows what it saved. */
  const previews = new Map<string, string | null>()
  let brainCaptured = false
  return {
    observe(evt: EngineSurfaceEvent): void {
      if (!('tool' in evt) || evt.tool !== MEMORY_CAPTURE_TOOL) return
      if (evt.type === 'tool.preview') previews.set(evt.stepId, evt.inputSummary)
      else if (evt.type === 'tool.finished' && !evt.failed) {
        brainCaptured = true
        opts.emit({ type: 'memory.saved', source: 'brain', gist: previews.get(evt.stepId) ?? null })
      }
    },
    /** After the reply: the proactive capture, unless the brain already saved in this turn. */
    async settle(): Promise<void> {
      if (!opts.proactive) return
      try {
        const saved = await opts.proactive.settle(brainCaptured)
        if (saved) opts.emit({ type: 'memory.saved', source: 'proactive', gist: saved.gist, thoughtId: saved.thoughtId })
      } catch (err) {
        console.error(`[${opts.logTag}] proactive memory capture failed; the reply stands`, err)
      }
    },
  }
}
