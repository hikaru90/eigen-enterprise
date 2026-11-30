import type { IslandHostApi, IslandInstance, IslandProps } from '../../../contracts/official-module'
import { tick } from 'svelte'
import { importIslandEntry } from './island-host-api'

/**
 * The browser half shared by `IslandHost` (a module page) and `ModuleEmbed` (an embed,
 * plan/phase-module-releases.md §11): keeps one island in line with the payload its component
 * holds. `sync()` reads the current payload: the same client entry gets `update(props)`; another
 * entry is destroyed and the new one hydrated on its fresh server HTML. Calls run one after another.
 */
export type IslandMountSource = { client: string; html: string; props: IslandProps }

export function createIslandMount(opts: {
  target: () => HTMLElement
  /** The payload to show now (read after a tick, so the component's new props are in). */
  current: () => IslandMountSource
  /** An island-own host API (an embed's); absent, the island uses `window.__eigenIslandHost`. */
  host?: IslandHostApi
}): { sync: () => Promise<void>; destroy: () => void } {
  let instance: IslandInstance | null = null
  let entryUrl: string | null = null
  let queue: Promise<void> = Promise.resolve()
  let destroyed = false

  async function apply(): Promise<void> {
    await tick()
    // A sync that outlived its component (an invalidation that removed the embed, e.g. a notice
    // marked seen) would hydrate the island again into a detached target.
    if (destroyed) return
    const next = opts.current()
    if (instance && entryUrl === next.client) {
      instance.update(next.props)
      return
    }
    const target = opts.target()
    if (instance) {
      instance.destroy()
      instance = null
      target.innerHTML = next.html
    }
    entryUrl = next.client
    const entry = await importIslandEntry(next.client)
    if (destroyed) return
    instance = opts.host
      ? entry.hydrate(target, next.props, opts.host)
      : entry.hydrate(target, next.props)
  }

  return {
    sync() {
      // A failed run still rejects for its caller; the next run starts regardless.
      const run = queue.catch(() => undefined).then(apply)
      queue = run
      return run
    },
    destroy() {
      destroyed = true
      instance?.destroy()
      instance = null
    },
  }
}
