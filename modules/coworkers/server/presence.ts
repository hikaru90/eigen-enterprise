import type { CoworkerView } from './service'
import type { CoworkerPresencePort, CoworkerPresenceStatus, TypingBoardPort } from '$lib/ports/messages'

/**
 * The co-workers' presence in Messages (Contribute 14aea69d), from facts: a
 * switched-on co-worker is available, busy while the typing board shows it
 * writing (a turn runs in this process), capped when today's AI budget is used
 * up (wish 32162c64), paused when switched off; a removed
 * one has no status. Changes: co-worker changes in this process and the board.
 */
export function coworkerPresencePort(deps: {
  list(): Promise<CoworkerView[]>
  board: Pick<TypingBoardPort, 'busy' | 'subscribe'>
  onCoworkersChanged(fn: () => void): () => void
  /** USD the co-worker spent on AI today (UTC), the same ledger its daily cap is checked against. */
  spentToday(userId: string): Promise<number>
}): CoworkerPresencePort {
  return {
    async statuses() {
      const out = new Map<string, CoworkerPresenceStatus>()
      for (const c of await deps.list()) {
        if (c.removedAt) continue
        if (!c.enabled) out.set(c.id, 'paused')
        else if (deps.board.busy(c.id)) out.set(c.id, 'busy')
        else out.set(c.id, (await deps.spentToday(c.id)) >= c.dailyCapUsd ? 'capped' : 'available')
      }
      return out
    },
    subscribe(onChange) {
      const a = deps.board.subscribe(() => onChange())
      const b = deps.onCoworkersChanged(onChange)
      return () => {
        a()
        b()
      }
    },
  }
}

/** Production: the database co-workers and change bus, and Messages' typing board (Messages passes its own). */
export async function liveCoworkerPresence(board: Pick<TypingBoardPort, 'busy' | 'subscribe'>): Promise<CoworkerPresencePort> {
  const [{ listCoworkers }, { onCoworkersChanged }, { ledgerSpentUsdToday }] = await Promise.all([
    import('./index'),
    import('./changes'),
    import('$lib/server/agent/ledger-spend'),
  ])
  return coworkerPresencePort({ list: listCoworkers, board, onCoworkersChanged, spentToday: ledgerSpentUsdToday })
}
