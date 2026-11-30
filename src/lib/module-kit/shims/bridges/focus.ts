/**
 * `$lib/presence/focus.svelte` in a module island (§13): the one thing the page has open, through
 * the `presence.focus` client service. Same getters as the core's: `getPresenceFocus()` and
 * `declarePresenceFocus(read)` (declared after every navigation, cleared when the component goes).
 */
import { onDestroy } from 'svelte'
import type { PresenceFocus } from '$lib/presence/focus.svelte'
import type { WhereItem } from '$lib/presence/where'
import { afterNavigate } from '../navigation'
import { bridgedRequired } from './bridge.svelte'

export type { PresenceFocus } from '$lib/presence/focus.svelte'

export function getPresenceFocus(): PresenceFocus {
  return bridgedRequired<PresenceFocus>('presence.focus', 'presence')
}

export function declarePresenceFocus(read: () => WhereItem | null): void {
  const focus = getPresenceFocus()
  afterNavigate(() => focus.set(read()))
  onDestroy(() => focus.set(null))
}
