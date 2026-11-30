/**
 * `$lib/calls/live-calls.svelte` in a module island (§13): the core's live call feed through the
 * `calls.live` client service. Same getter, same `LiveCalls` interface; the class and the setter
 * belong to the core's layout and are not exported here (an island importing them fails its build).
 */
import type { LiveCalls } from '$lib/calls/live-calls.svelte'
import { bridgedRequired } from './bridge.svelte'

export type { CallStreamSource, LiveCalls } from '$lib/calls/live-calls.svelte'

export function getLiveCalls(): LiveCalls {
  return bridgedRequired<LiveCalls>('calls.live', 'calls')
}
