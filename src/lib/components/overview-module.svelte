<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right'
  import { m } from '$lib/paraglide/messages.js'
  import type { ModuleOverview } from '$lib/server/overview/overview'

  /** A module's results list (used on /m/[id]): state, results, and the note when results can't be shown. */
  let { module }: { module: ModuleOverview } = $props()
</script>

<section class="min-w-0" data-testid="overview-module">
  <p class="sr-only" data-testid="overview-module-state">{module.active ? m.modules_status_active() : m.modules_status_inactive()}</p>
  {#if module.active && (module.results.length > 0 || module.note)}
    <Heading level={3} as="h2">{module.resultsTitle}</Heading>
    {#if module.results.length > 0}
      <ul class="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border">
        {#each module.results as result, i (i)}
          <li class="flex min-w-0 items-center justify-between gap-3 px-4 py-2.5 text-sm">
            {#if result.href}
              <a
                href={result.href}
                class="group inline-flex min-w-0 items-center gap-1 rounded-sm outline-none hover:underline hover:underline-offset-2 focus-visible:ring-2 -ring"
                target="_blank"
                rel="external noopener noreferrer"
                ><span class="truncate">{result.label}</span><ArrowUpRight
                  class="size-3 shrink-0 text-muted-foreground group-hover:text-foreground"
                  aria-hidden="true"
                /></a
              >
            {:else}
              <span class="min-w-0 truncate">{result.label}</span>
            {/if}
            {#if result.detail}
              <span class="shrink-0 text-xs text-muted-foreground">{result.detail}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if module.note}
      <p class="mt-2 text-xs text-muted-foreground" data-testid="overview-module-note">
        {module.note}
      </p>
    {/if}
  {/if}
</section>
