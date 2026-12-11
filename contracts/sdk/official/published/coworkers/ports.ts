// Published by the AI co-workers module (plan/phase-module-repos.md R5): the types of the port
// Messages reads. Imports nothing; the SDK carries a byte copy in
// contracts/sdk/official/published/coworkers/ (published.spec). The core's $lib/ports/coworkers keeps
// the full set (the host checks these are equal to it).

/** The port name: what Messages shows for each co-worker. */
export const COWORKERS_PRESENCE_PORT = 'coworkers.presence'

/** A co-worker's status in Messages. */
export type CoworkerPresenceStatus = 'available' | 'busy' | 'capped' | 'paused'

/** Messages' typing board, as far as co-workers read it (a co-worker writing is busy). */
export type PresenceBoard = {
  /** Whether this writer is writing anywhere right now. */
  busy(userId: string): boolean
  subscribe(fn: (f: { conversationId: string; typists: Array<{ userId: string; threadRootId: string | null }> }) => void): () => void
}

/** `coworkers.presence`: what Messages shows for each co-worker. */
export type CoworkersPresencePort = {
  /** Each co-worker's status by user id (absent: removed). */
  statuses(board: PresenceBoard): Promise<Map<string, CoworkerPresenceStatus>>
  /** Called when a status may have changed; returns the unsubscribe. */
  subscribe(board: PresenceBoard, onChange: () => void): () => void
}
