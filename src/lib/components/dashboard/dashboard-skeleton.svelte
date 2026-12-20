<script lang="ts">
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The dashboard while its first read for this tab runs (lib/dashboard/dashboard-cache.svelte.ts):
   * the page's shape — the greeting, Needs you across, the sections in two columns — so nothing
   * jumps when the data lands. Later visits show the kept dashboard instead.
   */
</script>

<PageFrame testid="dashboard-loading">
  <div role="status" aria-live="polite" aria-busy="true">
    <span class="sr-only">{m.dashboard_loading()}</span>
    <div class="flex min-w-0 items-start justify-between gap-3" aria-hidden="true">
      <div class="flex min-w-0 flex-col gap-2.5">
        <Skeleton class="h-8 w-64 max-w-full rounded-full" />
        <Skeleton class="h-4 w-80 max-w-full rounded-full" />
      </div>
      <Skeleton class="mt-1 h-8 w-28 shrink-0 rounded-full" />
    </div>
    <div class="mt-4 grid min-w-0 grid-cols-1 gap-2 @lg:grid-cols-2" aria-hidden="true">
      {#each [true, false, false, false, false] as wide, i (i)}
        <div class="flex min-w-0 flex-col gap-3 rounded-[1.75rem] bg-card p-5 {wide ? '@lg:col-span-2' : ''}">
          <Skeleton class="h-5 w-32 rounded-full" />
          <Skeleton class="h-11 w-full rounded-full bg-background" />
          <Skeleton class="h-11 w-full rounded-full bg-background" />
        </div>
      {/each}
    </div>
  </div>
</PageFrame>
