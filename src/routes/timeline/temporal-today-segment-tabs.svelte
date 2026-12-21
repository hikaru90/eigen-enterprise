<script lang="ts">
  import type { NowSegment } from './temporal-events-utils'
  import { m } from '$lib/paraglide/messages.js'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'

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

  // The kit's PillTabs as tabs (owner 2026-12-21: shadcn for everything): each segment with its count,
  // the overdue count red while there is any.
  const tabs = $derived([
    { id: 'todo' as const, label: m.graph_timeline_pill_todo(), count: tabCounts.todo },
    {
      id: 'overdue' as const,
      label: m.graph_timeline_pill_overdue(),
      count: tabCounts.overdue > 0 ? tabCounts.overdue : '—',
      countTone: tabCounts.overdue > 0 ? ('destructive' as const) : ('default' as const),
    },
    { id: 'done' as const, label: m.graph_timeline_pill_done(), count: tabCounts.done, countTone: 'primary' as const },
  ])
</script>

<PillTabs
  role="tablist"
  fill
  label={m.graph_timeline_tasks_segments_aria()}
  current={segment}
  {tabs}
  onselect={onSegmentChange}
/>
