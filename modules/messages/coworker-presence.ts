import { toolErrorCode } from 'eigen-sdk/official'
import { COWORKERS_PRESENCE_PORT as PORT, type CoworkersPresencePort, type PresenceBoard } from 'eigen-sdk/official/published/coworkers/ports'
import { messagesContext } from './context'
import type { CoworkerPresencePort, CoworkerPresenceStatus } from './published/ports'

type Via = {
  lookup: () => Promise<CoworkersPresencePort>
  watch: (cb: () => void) => () => void
}

const isUnavailable = (err: unknown) => toolErrorCode(err) === 'port_unavailable'

/**
 * The AI co-workers' presence in Messages through their port `coworkers.presence` (an official
 * module, plan/phase-module-releases.md §11), looked up at call time with this process's typing board.
 * Co-workers not loaded (`port_unavailable`): no co-worker has a status, so each shows as paused —
 * none of them works then. A subscription follows the provider (onPortChange: a load, swap or
 * rollback) and tells the listener, since the statuses may have changed with it.
 */
export function coworkerPresenceVia(
  board: PresenceBoard,
  via: Via = {
    lookup: () => messagesContext().ports.get<CoworkersPresencePort>(PORT),
    watch: (cb) => messagesContext().ports.onChange(PORT, cb),
  },
): CoworkerPresencePort {
  const current = async (): Promise<CoworkersPresencePort | null> => {
    try {
      return await via.lookup()
    } catch (err) {
      if (isUnavailable(err)) return null
      throw err
    }
  }
  return {
    async statuses(): Promise<Map<string, CoworkerPresenceStatus>> {
      return (await (await current())?.statuses(board)) ?? new Map()
    },
    subscribe(onChange) {
      let inner: (() => void) | null = null
      let closed = false
      let generation = 0
      const attach = async (tell: boolean) => {
        const mine = ++generation
        const port = await current()
        if (closed || mine !== generation) return
        inner?.()
        inner = port ? port.subscribe(board, onChange) : null
        if (tell) onChange()
      }
      const fail = (err: unknown) => console.error('[messages] following the AI co-workers’ presence failed', err)
      attach(false).catch(fail)
      const unwatch = via.watch(() => {
        attach(true).catch(fail)
      })
      return () => {
        closed = true
        unwatch()
        inner?.()
        inner = null
      }
    },
  }
}
