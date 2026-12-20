<script lang="ts">
  import type { NowSegment } from './temporal-events-utils'
  import { m } from '$lib/paraglide/messages.js'

  type TimelineSegmentTabCounts = {
    todo: number
    done: number
    overdue: number
  }

  type Props = {
    segment: NowSegment
    tabCounts: TimelineSegmentTabCounts
    onSegmentChange: (segment: NowSegment) => void
  }

  let { segment, tabCounts, onSegmentChange }: Props = $props()

  const todayTabItems = $derived([
    {
      segment: 'todo' as const,
      count: tabCounts.todo,
      label: m.graph_timeline_pill_todo(),
      countClass: 'text-foreground',
    },
    {
      segment: 'overdue' as const,
      count: tabCounts.overdue,
      label: m.graph_timeline_pill_overdue(),
      countClass: tabCounts.overdue > 0 ? 'text-destructive' : 'text-foreground',
    },
    {
      segment: 'done' as const,
      count: tabCounts.done,
      label: m.graph_timeline_pill_done(),
      countClass: 'text-primary',
    },
  ] as const)
</script>

<div
  class="grid w-full grid-cols-3 gap-0.5 rounded-2xl bg-muted p-0.5"
  role="tablist"
  aria-label={m.graph_timeline_tasks_segments_aria()}
>
  {#each todayTabItems as tab (tab.segment)}
    <button
      type="button"
      role="tab"
      aria-selected={segment === tab.segment}
      class="flex cursor-pointer flex-col items-center justify-center rounded-xl px-1.5 py-1.5 text-center transition-colors {segment ===
      tab.segment
        ? 'surface-light'
        : 'bg-transparent text-muted-foreground hover:text-foreground'}"
      onclick={() => onSegmentChange(tab.segment)}
    >
      <p
        class="text-base font-semibold tabular-nums leading-none {segment === tab.segment
          ? ''
          : tab.countClass}"
      >
        {tab.count > 0 || tab.segment !== 'overdue' ? tab.count : '—'}
      </p>
      <p
        class="mt-0.5 text-xs {segment === tab.segment
          ? 'font-medium'
          : 'font-normal'}"
      >
        {tab.label}
      </p>
    </button>
  {/each}
</div>
