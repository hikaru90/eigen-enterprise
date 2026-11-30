/**
 * `$lib/calls/call-presence.svelte` in a module island (§13): which call this browser is in, through
 * the `calls.presence` client service (the Messages call button's "already in a call" check). Same
 * getter, same `CallPresence` interface; the setter belongs to the core's layout. The class and the
 * channel stay available as they are: the call tab (Calls) runs its own and tells the other tabs.
 */
import type { CallPresence } from '../../../calls/call-presence.svelte'
import { bridgedRequired } from './bridge.svelte'

export {
  browserPresenceChannel,
  CallPresence,
  PRESENCE_CHANNEL,
} from '../../../calls/call-presence.svelte'
export type {
  PresenceChannel,
  PresenceMessage,
  PresentCall,
  TrackedCall,
} from '../../../calls/call-presence.svelte'

export function getCallPresence(): CallPresence {
  return bridgedRequired<CallPresence>('calls.presence', 'calls')
}
