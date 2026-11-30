import type { IslandClientService } from '../../../../../contracts/official-module'
/**
 * A core client service inside a module island (plan/phase-module-releases.md §13). The island has
 * its own Svelte runtime, so it cannot track the core keeper's `$state`; the bridge subscribes to
 * the service and bumps an island-side `$state` on every change. Every read through the returned
 * object reads that state first, so island templates and `$derived`s update with the core.
 *
 * Called while a component initialises (as the core's `getContext` getters are); the subscription
 * ends when that component is destroyed. Returns the keeper with the same public interface (its
 * getters and methods run on the core's own keeper), or null where the core has none.
 */
import { onDestroy } from 'svelte'
import { islandHost } from '../island.svelte'

export function bridged<T extends object>(name: string): T | null {
  const service = islandHost().service(name) as IslandClientService<T | null>
  const core = service.get()
  if (core === null) return null
  let version = $state(0)
  onDestroy(service.subscribe(() => (version += 1)))
  return new Proxy(core, {
    get(target, key) {
      void version
      const value = Reflect.get(target, key, target) as unknown
      // Methods run on the keeper itself (its private fields are not on the proxy).
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value
    },
    set(target, key, value) {
      return Reflect.set(target, key, value, target)
    },
  })
}

/** A service the core always has on a nucleus page: null means it is missing there. */
export function bridgedRequired<T extends object>(name: string, what: string): T {
  const value = bridged<T>(name)
  if (value === null)
    throw new Error(`${what}: the core's "${name}" service has no keeper on this page`)
  return value
}
