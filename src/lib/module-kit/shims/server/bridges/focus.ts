/** `$lib/presence/focus.svelte` in a module's SERVER bundle (§13): nothing open yet, as the core renders it. */
import type { WhereItem } from '../../../../presence/where'
import { PresenceFocus } from '../../../../presence/focus.svelte'

export type { PresenceFocus }

export function getPresenceFocus(): PresenceFocus {
  return new PresenceFocus(() => {})
}

/** Declared in the browser after each navigation; a server render declares nothing. */
export function declarePresenceFocus(_read: () => WhereItem | null): void {}
