import type { PersistedChatMessage } from '$lib/chat/normalize-messages'

type Step = { content: string; metadata: Record<string, unknown> }
type Turn = { sessionId: string; userId: string; steps: Step[] }

/**
 * The chat turns this process is answering right now (wish 7cab338c). A turn
 * runs to its end on the server whether or not its browser still reads the
 * stream (handle-agent-chat-post.ts); this is how the chat and History learn
 * a conversation is still working when the person comes back to it, and what
 * it did so far (the turn's steps are stored only when it finishes).
 * Process memory: the one running eigenEnterprise of the company answers
 * every turn; a restart ends the turns it was running anyway.
 */
export class RunningChatTurns {
  #turns = new Set<Turn>()

  /** A turn began; the returned function ends it. `steps` is the turn's own live list. */
  start(turn: Turn): () => void {
    const entry = { ...turn }
    this.#turns.add(entry)
    return () => {
      this.#turns.delete(entry)
    }
  }

  #of(userId: string, sessionId: string): Turn | undefined {
    let last: Turn | undefined
    for (const t of this.#turns) if (t.userId === userId && t.sessionId === sessionId) last = t
    return last
  }

  running(userId: string, sessionId: string): boolean {
    return this.#of(userId, sessionId) !== undefined
  }

  runningSessions(userId: string): Set<string> {
    const out = new Set<string>()
    for (const t of this.#turns) if (t.userId === userId) out.add(t.sessionId)
    return out
  }

  /** The newest running turn's steps so far, as the stored rows they become. */
  liveSteps(userId: string, sessionId: string): PersistedChatMessage[] {
    const turn = this.#of(userId, sessionId)
    if (!turn) return []
    return turn.steps.map((s, i) => ({
      id: `live-${sessionId}-${i}`,
      role: 'assistant',
      content: s.content,
      metadata: s.metadata,
    }))
  }
}

/** The process's registry (one per running eigenEnterprise). */
export const runningChatTurns = new RunningChatTurns()
