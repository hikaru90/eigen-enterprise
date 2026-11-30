/**
 * `$lib/presence/company-presence.svelte` in a module island (§13): where everyone is working,
 * through the `presence.company` client service. Same getter and interface: the feed, or null
 * while Messages (which owns presence) is off.
 */
import type { CompanyPresence } from '$lib/presence/company-presence.svelte'
import { bridged } from './bridge.svelte'

export type {
  CompanyPresence,
  CompanyPresenceEntry,
  CompanyPresenceEnv,
  CompanyPresenceFrame,
  PresencePerson,
  PresenceStreamSource,
} from '$lib/presence/company-presence.svelte'

export function getCompanyPresence(): CompanyPresence | null {
  return bridged<CompanyPresence>('presence.company')
}
