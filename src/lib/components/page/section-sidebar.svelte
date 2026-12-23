<script lang="ts" module>
  import type { Component } from 'svelte'

  export type SectionItem = { id: string; label: string; href: Pathname; icon: Component }
  /** One group of the sidebar; `label` null = no heading, only the gap. */
  export type SectionGroup = { id: string; label: string | null; items: SectionItem[] }
</script>

<script lang="ts">
  import type { Pathname } from '$app/types'
  import { Button } from '$lib/components/ui/button'
  import { SearchField } from '$lib/components/ui/search-field'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The one second sidebar (owner, 2026-12-20 for Settings; 2026-12-23 for the Email Studio): an area's sections in
   * their groups, left of the open section; the shell's own sidebar stays as it is. The search box narrows the list
   * by section name as you type (a nav filter, nothing more). On a narrow pane the same list opens from a drop-down
   * (SectionMenu).
   */
  let {
    groups,
    current,
    label,
    searchPlaceholder,
    testId,
    onpick,
  }: {
    groups: readonly SectionGroup[]
    /** The open section's id. */
    current: string | null
    /** The nav's name for screen readers. */
    label: string
    searchPlaceholder: string
    /** Prefix of every test id in here: `<testId>-nav-<section>`. */
    testId: string
    /** A section was chosen (the drop-down closes on it). */
    onpick?: () => void
  } = $props()

  let query = $state('')
  const shown = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase()
    if (!q) return groups
    return groups
      .map((g) => ({ ...g, items: g.items.filter((s) => s.label.toLocaleLowerCase().includes(q)) }))
      .filter((g) => g.items.length > 0)
  })
</script>

<div class="flex min-w-0 flex-col gap-1" data-testid="{testId}-sidebar">
  <SearchField
    bind:value={query}
    placeholder={searchPlaceholder}
    aria-label={searchPlaceholder}
    data-testid="{testId}-search"
  />

  <nav class="min-w-0" aria-label={label} data-testid="{testId}-nav">
    {#each shown as g (g.id)}
      {#if g.label}
        <p class="px-3 pt-4 pb-1 text-xs text-muted-foreground" data-testid="{testId}-group-{g.id}">
          {g.label}
        </p>
      {/if}
      <ul class="flex flex-col gap-0.5 {g.label ? '' : 'pt-4'}">
        {#each g.items as s (s.id)}
          {@const Icon = s.icon}
          {@const here = current === s.id}
          <li>
            <Button
              variant="ghost"
              href={s.href}
              onclick={onpick}
              aria-current={here ? 'page' : undefined}
              data-testid="{testId}-nav-{s.id}"
              class="group w-full min-w-0 justify-start gap-2.5
                {here ? 'surface-rim bg-white/75 font-medium text-foreground dark:bg-white/10' :'text-foreground hover:bg-accent/60'}"
            >
              <Icon
                class={here ? '' : 'text-muted-foreground group-hover:text-foreground'}
                aria-hidden="true"
                strokeWidth={1.75}
              />
              <span class="min-w-0 truncate">{s.label}</span>
            </Button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="px-3 pt-4 text-sm text-muted-foreground" data-testid="{testId}-search-empty">
        {m.settings_search_empty()}
      </p>
    {/each}
  </nav>
</div>
