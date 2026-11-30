/** `$lib/presence/company-presence.svelte` in a module's SERVER bundle (§13): nobody yet, as the core renders it. */
import { CompanyPresence } from '../../../../presence/company-presence.svelte'
import { browserOnly, presenceOn } from './common'

export type {
  CompanyPresenceEntry,
  CompanyPresenceEnv,
  CompanyPresenceFrame,
  PresencePerson,
  PresenceStreamSource,
} from '../../../../presence/company-presence.svelte'
export type { CompanyPresence }

export function getCompanyPresence(): CompanyPresence | null {
  const on = presenceOn()
  if (!on) return null
  return new CompanyPresence({
    me: on.me,
    open: browserOnly('presence'),
    win: browserOnly('presence'),
    fetch: browserOnly('presence'),
    areaName: () => null,
  })
}
