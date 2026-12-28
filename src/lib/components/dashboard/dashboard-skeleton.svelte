<script lang="ts">
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { DEFAULT_SECTION_WIDTH, sectionSpans, type SectionId } from '$lib/dashboard/sections'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The dashboard while its first read for this tab runs (lib/dashboard/dashboard-cache.svelte.ts):
   * the page's own measures — the title slot, the grid, its tiles in the default order and widths —
   * so nothing jumps when the data lands. Later visits show the kept dashboard instead.
   */
  const SECTIONS: { id: SectionId; room: string }[] = [
    { id: 'brain', room: 'min-h-[84rem] @2xl:min-h-[45rem]' },
    { id: 'needs_you', room: 'min-h-56' },
    { id: 'messages', room: 'min-h-56' },
    { id: 'coworkers', room: 'min-h-56' },
  ]
  const ids = SECTIONS.map((s) => s.id)
  const on2 = sectionSpans(ids, (id) => DEFAULT_SECTION_WIDTH[id], 2)
  const on4 = sectionSpans(ids, (id) => DEFAULT_SECTION_WIDTH[id], 4)
</script>

<div class="flex-1 bg-(--tiles-ground)">
  <PageFrame testid="dashboard-loading">
    <div role="status" aria-live="polite" aria-busy="true" data-page-head>
      <span class="sr-only">{m.dashboard_loading()}</span>
      <div class="flex min-w-0 flex-wrap items-start justify-between gap-x-3" aria-hidden="true">
        <div class="min-h-[calc(var(--title-row-h)+3.75rem)] min-w-0 @lg:min-h-[calc(var(--title-row-h)+2.5rem)]">
          <div class="flex min-h-(--title-row-h) items-center"><Skeleton class="h-7 w-56" /></div>
          <Skeleton class="h-4 w-72 max-w-full" />
        </div>
        <Skeleton class="mt-6 h-8 w-28 shrink-0" />
      </div>
      <div class="mt-10 grid min-w-0 grid-cols-1 gap-5 @2xl:grid-cols-12" aria-hidden="true">
        {#each SECTIONS as { id, room } (id)}
          <div class="tile {room} min-w-0 gap-6 p-6 @2xl:col-span-(--span-2) @5xl:col-span-(--span-4)" style="--span-2: {on2[id]}; --span-4: {on4[id]}">
            <Skeleton class="h-8 w-32 bg-(--tiles-track)" />
            <Skeleton class="h-4 w-full bg-(--tiles-track)" />
            <Skeleton class="h-4 w-2/3 bg-(--tiles-track)" />
          </div>
        {/each}
      </div>
    </div>
  </PageFrame>
</div>
