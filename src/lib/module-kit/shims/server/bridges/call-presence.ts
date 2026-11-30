/** `$lib/calls/call-presence.svelte` in a module's SERVER bundle (§13): in no call, as the core renders it. */
import { CallPresence } from '../../../../calls/call-presence.svelte'

export { browserPresenceChannel, PRESENCE_CHANNEL } from '../../../../calls/call-presence.svelte'
export type {
  PresenceChannel,
  PresenceMessage,
  PresentCall,
  TrackedCall,
} from '../../../../calls/call-presence.svelte'
export { CallPresence }

export function getCallPresence(): CallPresence {
  return new CallPresence()
}
