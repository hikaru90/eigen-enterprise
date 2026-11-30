import type { IslandClientService } from '../../../contracts/official-module'
import type { AppUpdate } from '$lib/app-update/state.svelte'
import type { CallPresence } from '$lib/calls/call-presence.svelte'
import type { LiveCalls } from '$lib/calls/live-calls.svelte'
import type { SelfPresence } from '$lib/messages/self-presence.svelte'
import type { CompanyPresence } from '$lib/presence/company-presence.svelte'
import type { PresenceFocus } from '$lib/presence/focus.svelte'
import type { ChangeFeed } from '$lib/svelte/change-feed'
import { registerClientService } from './client-services'

/**
 * The nucleus layout's keepers as client services (plan/phase-module-releases.md §13): `get()` is
 * the keeper itself (or null where the layout has none: my status and everyone's presence only
 * while presence is on), `subscribe(fn)` its explicit change feed (`keeper.changes`).
 */
export function keeperService<T extends { changes: ChangeFeed } | null>(
  keeper: T,
): IslandClientService<T> {
  return {
    get: () => keeper,
    // A keeper the layout does not have never changes: nothing to listen to.
    subscribe: (fn) => (keeper ? keeper.changes.subscribe(fn) : () => {}),
  }
}

/** The nucleus layout's keepers, as it creates them. */
export type CoreClientKeepers = {
  liveCalls: LiveCalls
  callPresence: CallPresence
  selfPresence: SelfPresence | null
  company: CompanyPresence | null
  focus: PresenceFocus
  /** The tab's stale-build state (the root layout's reload banner reads it). */
  appUpdate: AppUpdate
}

/** Register them (browser only); returns their removal. */
export function registerCoreClientServices(keepers: CoreClientKeepers): () => void {
  const offs = [
    registerClientService('calls.live', keeperService(keepers.liveCalls)),
    registerClientService('calls.presence', keeperService(keepers.callPresence)),
    registerClientService('presence.self', keeperService(keepers.selfPresence)),
    registerClientService('presence.company', keeperService(keepers.company)),
    registerClientService('presence.focus', keeperService(keepers.focus)),
    registerClientService('app.update', keeperService(keepers.appUpdate)),
  ]
  return () => {
    for (const off of offs) off()
  }
}
