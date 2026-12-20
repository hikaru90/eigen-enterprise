<script lang="ts">
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The dashboard while its first read for this tab runs (lib/dashboard/dashboard-cache.svelte.ts):
   * the page's shape — the greeting, then paper tiles on the stone ground (docs/design-system.md › Tiles) — so nothing
   * jumps when the data lands. Later visits show the kept dashboard instead.
   */
</script>

<div class="flex-1 bg-(--tiles-ground)">
<PageFrame testid="dashboard-loading">
  <!-- The title slot as the real dashboard has it: the greeting centred in the pane's first 64px row. -->
  <div role="status" aria-live="polite" aria-busy="true" data-page-head>
    <span class="sr-only">{m.dashboard_loading()}</span>
    <div class="flex min-w-0 items-start justify-between gap-3 pt-4" aria-hidden="true">
      <div class="flex min-w-0 flex-col gap-4">
        <Skeleton class="h-8 w-64 max-w-full rounded-full" />
        <Skeleton class="h-4 w-80 max-w-full rounded-full" />
      </div>
      <Skeleton class="h-8 w-28 shrink-0 rounded-full" />
    </div>
    <div class="mt-6 grid min-w-0 grid-cols-1 gap-4 @lg:grid-cols-2" aria-hidden="true">
      {#each [true, false, false, false, false] as wide, i (i)}
        <div class="tile {wide ? '@lg:col-span-2' : ''}">
          <Skeleton class="h-4 w-28 rounded-full bg-(--tiles-track)" />
          <Skeleton class="h-12 w-20 rounded-xl bg-(--tiles-track)" />
          <Skeleton class="h-4 w-full rounded-full bg-(--tiles-track)" />
          <Skeleton class="h-4 w-2/3 rounded-full bg-(--tiles-track)" />
        </div>
      {/each}
    </div>
  </div>
</PageFrame>
</div>
