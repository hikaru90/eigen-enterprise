/** `$lib/messages/self-presence.svelte` in a module's SERVER bundle (§13): no status yet, as the core renders it. */
import { SelfPresence } from '../../../../messages/self-presence.svelte'
import { browserOnly, presenceOn } from './common'

export type { MyPresenceView, SelfPresenceFetch } from '../../../../messages/self-presence.svelte'
export type { SelfPresence }

export function getSelfPresence(): SelfPresence | null {
  if (!presenceOn()) return null
  return new SelfPresence({ fetch: browserOnly('presence'), hidden: () => false })
}
