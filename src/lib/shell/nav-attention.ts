import type { ShellAttention } from '$lib/kernel/shell-tools'

/**
 * The sidebar's figures as AppShell takes them (owner, 2026-12-20): `navCounts` by nav item id
 * (a module's entry has the module's id), zeros left out so an entry without news shows nothing;
 * `navAttention` the ids of the entries that need the person (a mark, no number).
 */

/** Messages comes from the shell's own live counter (null: Messages is off); the rest from shell.attention. */
export function navCountsOf(view: ShellAttention | null, messages: number | null): Record<string, number> {
  const out: Record<string, number> = {}
  if (messages !== null && messages > 0) out.messages = messages
  for (const { module, count } of view?.counts ?? []) {
    // The live counter is the truth for Messages (the layout's read leaves it out anyway).
    if (module === 'messages') continue
    if (count > 0) out[module] = count
  }
  return out
}

export function navAttentionOf(view: ShellAttention | null): string[] {
  return (view?.attention ?? []).map((a) => a.module)
}
