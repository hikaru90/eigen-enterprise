/**
 * The chat turns running on this server right now, by chat session id (wish
 * 7cab338c / d7d763fb). A turn belongs to the server, not to the page that
 * started it: leaving the chat never stops it, and a page that comes back
 * asks here whether its session still works, to show it and wait for it.
 *
 * In-process state: a turn runs inside this process (handleAgentChatPost),
 * so the process that runs it is the one that knows it runs.
 */
const running = new Map<string, number>()

/** Mark a session's turn as running; call the returned function exactly once when it ends. */
export function markTurnRunning(sessionId: string): () => void {
  running.set(sessionId, (running.get(sessionId) ?? 0) + 1)
  let released = false
  return () => {
    if (released) throw new Error(`running turn of session ${sessionId} released twice`)
    released = true
    const left = (running.get(sessionId) ?? 0) - 1
    if (left > 0) running.set(sessionId, left)
    else running.delete(sessionId)
  }
}

/** Whether a turn of this chat session is running right now. */
export function isTurnRunning(sessionId: string): boolean {
  return running.has(sessionId)
}
