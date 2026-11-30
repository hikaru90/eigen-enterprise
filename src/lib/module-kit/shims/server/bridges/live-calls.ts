/** `$lib/calls/live-calls.svelte` in a module's SERVER bundle (§13): an empty feed, as the core renders it. */
import { LiveCalls } from '../../../../calls/live-calls.svelte'

export type { CallStreamSource } from '../../../../calls/live-calls.svelte'
export type { LiveCalls }

export function getLiveCalls(): LiveCalls {
  return new LiveCalls()
}
