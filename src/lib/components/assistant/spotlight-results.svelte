<script lang="ts">
  import type { SpotlightSearch } from './spotlight-search.svelte'
  import Brain from '@lucide/svelte/icons/brain'
  import Compass from '@lucide/svelte/icons/compass'
  import LayoutGrid from '@lucide/svelte/icons/layout-grid'
  import User from '@lucide/svelte/icons/user'
  import type { QuickSearchEntry } from '$lib/kernel/search-tools'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The spotlight's quick-search list (wish b932e322), under the field: features, modules,
   * people and the company brain matching what is typed. The field keeps focus (a press here
   * must not move it); the picked row is the field's active descendant.
   */
  let {
    search,
    listId,
    onopen,
  }: { search: SpotlightSearch; listId: string; onopen: (entry: QuickSearchEntry) => void } =
    $props()

  const ICONS = { feature: Compass, module: LayoutGrid, person: User, brain: Brain } as const
  const KIND_LABEL = {
    feature: () => m.spotlight_kind_feature(),
    module: () => m.spotlight_kind_module(),
    person: () => m.spotlight_kind_person(),
    brain: () => m.spotlight_kind_brain(),
  } as const
</script>

{#if search.results.length > 0}
  <ul
    id={listId}
    role="listbox"
    aria-label={m.spotlight_results_label()}
    class="absolute inset-x-0 top-full mt-2 max-h-[50vh] overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-2xl"
    data-testid="spotlight-results"
  >
    {#each search.results as entry, i (entry.id)}
      {@const Icon = ICONS[entry.kind]}
      <li
        id={`${listId}-${i}`}
        role="option"
        aria-selected={i === search.selected}
        class={[
          'flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm',
          i === search.selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
        ]}
        onmousedown={(event) => event.preventDefault()}
        onclick={() => onopen(entry)}
      >
        <Icon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" strokeWidth={1.75} />
        <span class="min-w-0 flex-1 truncate">
          {entry.title}
          {#if entry.subtitle}
            <span class="text-muted-foreground"> · {entry.subtitle}</span>
          {/if}
        </span>
        <span class="shrink-0 text-xs text-muted-foreground">{KIND_LABEL[entry.kind]()}</span>
      </li>
    {/each}
  </ul>
{:else if search.error}
  <p
    class="absolute inset-x-0 top-full mt-2 rounded-2xl border border-border bg-popover px-4 py-2 text-sm text-destructive shadow-2xl"
    role="alert"
    data-testid="spotlight-results-error"
  >
    {m.spotlight_search_failed({ error: search.error })}
  </p>
{/if}
