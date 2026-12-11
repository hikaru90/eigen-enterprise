/**
 * `$lib/module-host/client-services` in a module island (plan/phase-module-releases.md §13). The
 * core's registry lives in the core's bundle; a module's client build that bundled its own copy
 * (a core component such as `module-embed-island.svelte` placed inside an island: Messages renders
 * Calls' call-button embed) got an empty registry, and every service lookup failed with
 * `service_unavailable`. Here a lookup asks the core's page host on window, whose `service` is the
 * core's own `clientService`; registering belongs to the core's layout and is refused.
 */
import {
  ISLAND_HOST_GLOBAL,
  type IslandClientService,
  type IslandHostApi,
} from '../../../../contracts/official-module'

export class ServiceUnavailableError extends Error {
  readonly code = 'service_unavailable'
  constructor(name: string) {
    super(`service_unavailable: the core has no client service "${name}" on this page`)
  }
}

export function registerClientService(name: string): never {
  throw new Error(`module island: client service "${name}" is the core's to register, not an island's`)
}

/** The core's service by name, through the core's page host; throws when the page has no host. */
export function clientService(name: string): IslandClientService {
  const host = (window as unknown as Record<string, IslandHostApi | undefined>)[ISLAND_HOST_GLOBAL]
  if (!host) throw new ServiceUnavailableError(name)
  return host.service(name)
}
