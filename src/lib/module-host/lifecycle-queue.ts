import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * One official-module lifecycle operation at a time, kernel-wide (plan/phase-module-releases.md
 * §9): load, swap, install, rollback. Every one of them touches process-wide state (the mount
 * table, the port registry and its watchers, the kernel registry, a module's migrations and its
 * recorded release), so two of them interleaving could let the earlier call finish last and leave
 * the older version mounted. Each operation waits for the ones called before it to settle, then
 * runs against the state they left; it never sees a half-swapped module.
 *
 * - An operation that rejects rejects to its own caller only; the queue moves on to the next.
 * - A step of the running operation (host.install → loader.loadVersion) runs inside it rather
 *   than queueing behind it (which would deadlock). Work an operation leaves running after it
 *   settled queues like any other caller.
 *
 * In-process state, one per server (like the mount table and the port registry).
 */

type Turn = { what: string; done: boolean }

const current = new AsyncLocalStorage<Turn>()
let tail: Promise<unknown> = Promise.resolve()

export function inModuleLifecycle<T>(what: string, fn: () => T | Promise<T>): Promise<T> {
  const running = current.getStore()
  if (running && !running.done) return Promise.resolve().then(fn)

  const turn: Turn = { what, done: false }
  const result = tail.then(() =>
    current.run(turn, async () => {
      try {
        return await fn()
      } finally {
        turn.done = true
      }
    }),
  )
  // The next operation waits for this one to settle, whichever way; the caller gets the rejection.
  tail = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}
