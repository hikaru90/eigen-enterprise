<script lang="ts">
  import type { SpotlightSearch } from './spotlight-search.svelte'
  import Brain from '@lucide/svelte/icons/brain'
  import Compass from '@lucide/svelte/icons/compass'
  import LayoutGrid from '@lucide/svelte/icons/layout-grid'
  import User from '@lucide/svelte/icons/user'
  import * as Popover from '$lib/components/ui/popover'
  import type { QuickSearchEntry } from '$lib/kernel/search-tools'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The spotlight's quick-search list (wish b932e322), under the field: features, modules,
   * people and the company brain matching what is typed. The field keeps focus (a press here
   * must not move it); the picked row is the field's active descendant.
   *
   * A shadcn Popover anchored to the spotlight's form (`anchor`), so it wears the one popover
   * surface. The spotlight owns opening and closing (Esc, a click on the page, asking): the
   * popover never closes itself and never takes focus.
   */
  let {
    search,
    listId,
    anchor,
    side = 'bottom',
    onopen,
  }: {
    search: SpotlightSearch
    listId: string
    /** The element the list floats under (the spotlight's form); it sets the list's width. */
    anchor: HTMLElement | null
    /** Above the field in the panel, whose composer sits at the bottom. */
    side?: 'top' | 'bottom'
    onopen: (entry: QuickSearchEntry) => void
  } = $props()

  const ICONS = { feature: Compass, module: LayoutGrid, person: User, brain: Brain } as const
  const KIND_LABEL = {
    feature: () => m.spotlight_kind_feature(),
    module: () => m.spotlight_kind_module(),
    person: () => m.spotlight_kind_person(),
    brain: () => m.spotlight_kind_brain(),
  } as const

  const open = $derived(search.results.length > 0 || Boolean(search.error))
</script>

<Popover.Root {open}>
  <!-- z-[57]: above the spotlight (z-[56]) and its scrim (z-[55]). A press inside must not
       move focus off the field (that would close the spotlight). -->
  <Popover.Content
    customAnchor={anchor}
    {side}
    align="start"
    sideOffset={8}
    trapFocus={false}
    interactOutsideBehavior="ignore"
    escapeKeydownBehavior="ignore"
    onOpenAutoFocus={(event) => event.preventDefault()}
    onCloseAutoFocus={(event) => event.preventDefault()}
    onmousedown={(event) => event.preventDefault()}
    class="z-[57] w-(--bits-popover-anchor-width) gap-0 text-sm {search.results.length > 0
      ? 'p-1.5'
      : 'px-4 py-2'}"
  >
    {#if search.results.length > 0}
      <ul
        id={listId}
        role="listbox"
        aria-label={m.spotlight_results_label()}
        class="max-h-[50vh] overflow-y-auto"
        data-testid="spotlight-results"
      >
        {#each search.results as entry, i (entry.id)}
          {@const Icon = ICONS[entry.kind]}
          <li
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === search.selected}
            class={[
              'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2',
              i === search.selected ? 'bg-muted' : 'hover:bg-muted',
            ]}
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
      <p class="text-destructive" role="alert" data-testid="spotlight-results-error">
        {m.spotlight_search_failed({ error: search.error })}
      </p>
    {/if}
  </Popover.Content>
</Popover.Root>
