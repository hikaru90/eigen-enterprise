/**
 * `$lib/messages/self-presence.svelte` in a module island (§13): my own status through the
 * `presence.self` client service. Same getter and interface: the keeper, or null while Messages
 * (which owns presence) is off.
 */
import type { SelfPresence } from '$lib/messages/self-presence.svelte'
import { bridged } from './bridge.svelte'

export type {
  MyPresenceView,
  SelfPresence,
  SelfPresenceFetch,
} from '$lib/messages/self-presence.svelte'

export function getSelfPresence(): SelfPresence | null {
  return bridged<SelfPresence>('presence.self')
}
