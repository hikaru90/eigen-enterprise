<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { TemporalEventListItem } from '../api/temporal-events/+server'
  import type { Snippet } from 'svelte'
  import { isTaskListItem, type NowSegment } from './temporal-events-utils'
  import { isOverdueItem } from '$lib/graph/timeline-overdue'
  import { groupTaskRows, type TaskExtraRow, type TaskGroupKey } from '$lib/memory/task-rows'
  import { m } from '$lib/paraglide/messages.js'
  import TemporalTimelineTaskRow from './temporal-timeline-task-row.svelte'

  type Props = {
    items: TemporalEventListItem[]
    doneItems: TemporalEventListItem[]
    overdueItems: TemporalEventListItem[]
    selectedItemId: string | null
    updatingEventId?: string | null
    timeZone: string
    segment: NowSegment
    embedded?: boolean
    onSelect: (item: TemporalEventListItem) => void
    onQuickAction: (eventId: string, action: 'mark_done' | 'reopen') => void
    onLongPress?: (item: TemporalEventListItem) => void
    onAssignProject?: (item: TemporalEventListItem) => void
    onGoToOverdue?: () => void
    /**
     * Memory › Tasks (owner 2026-12-20): group the segment's rows by project (then Inbox, dates from
     * notes, other places) and mix in rows from the other task stores, already filtered to this
     * segment, drawn by `extraRow`. `hideOwn` = only those rows (the "I assigned" view).
     */
    grouped?: boolean
    extraRows?: TaskExtraRow[]
    extraRow?: Snippet<[TaskExtraRow]>
    hideOwn?: boolean
    emptyText?: string | null
  }

  let {
    items,
    doneItems,
    overdueItems,
    selectedItemId,
    updatingEventId = null,
    timeZone,
    segment,
    embedded = false,
    onSelect,
    onQuickAction,
    onLongPress,
    onAssignProject,
    onGoToOverdue: _onGoToOverdue,
    grouped = false,
    extraRows = [],
    extraRow,
    hideOwn = false,
    emptyText = null,
  }: Props = $props()

  const segmentOwn = $derived<TemporalEventListItem[]>(
    hideOwn ? [] : segment === 'done' ? doneItems : segment === 'overdue' ? overdueItems : items,
  )
  const groups = $derived(grouped ? groupTaskRows(segmentOwn, extraRows, isTaskListItem) : [])
  const segmentEmpty = $derived(
    segment === 'done'
      ? m.graph_timeline_done_empty()
      : segment === 'overdue'
        ? m.graph_timeline_overdue_empty()
        : m.graph_timeline_focus_empty(),
  )

  function groupLabel(g: TaskGroupKey): string {
    if (g.kind === 'project') return g.label
    if (g.kind === 'inbox') return m.tasks_group_inbox()
    if (g.kind === 'dates') return m.tasks_group_dates()
    return m.tasks_group_elsewhere()
  }
</script>

{#if grouped}
  <div class="flex min-w-0 flex-col gap-4" data-testid="tasks-groups">
    {#if groups.length === 0}
      <p class="text-muted-foreground px-4 py-8 text-center text-sm">{emptyText ?? segmentEmpty}</p>
    {/if}
    {#each groups as g (g.key)}
      <section class="min-w-0" data-testid="tasks-group" data-group={g.group.kind}>
        <Heading level={3}
          id="tasks-group-{g.key}"
          class="mb-1.5 gap-2 px-1 text-muted-foreground"
        >
          <span
            class="size-2.5 shrink-0 rounded-[3px] {g.group.kind === 'project'
              ? 'bg-foreground/70'
              : 'bg-muted-foreground/30'}"
            aria-hidden="true"
          ></span>
          <span class="truncate">{groupLabel(g.group)}</span>
          <span class="tabular-nums">{g.own.length + g.extra.length}</span>
        </Heading>
        <ul
          class="overflow-hidden rounded-xl border border-border bg-card"
          role="listbox"
          aria-labelledby="tasks-group-{g.key}"
        >
          {#each g.own as item (item.id)}
            <TemporalTimelineTaskRow
              {item}
              {selectedItemId}
              {updatingEventId}
              {timeZone}
              showWhen={!!item.startAt}
              showOverdueDuration={segment === 'overdue' || isOverdueItem(item)}
              showProject={false}
              {onSelect}
              {onQuickAction}
              {onLongPress}
              {onAssignProject}
            />
          {/each}
          {#each g.extra as row (row.key)}
            {@render extraRow?.(row)}
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{:else}

<div class={embedded ? 'min-w-0' : 'relative min-h-0 flex-1'}>
  <div
    class={embedded
      ? ''
      : 'absolute inset-0 overflow-y-auto pb-28 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden'}
    role="listbox"
    aria-label={m.graph_timeline_tasks_aria()}
  >
    {#if segment === 'todo'}
      {#if items.length === 0}
        <p class="text-muted-foreground px-4 py-8 text-center text-sm">
          {m.graph_timeline_focus_empty()}
        </p>
      {:else}
        <ul>
          {#each items as item (item.id)}
            <TemporalTimelineTaskRow
              {item}
              {selectedItemId}
              {updatingEventId}
              {timeZone}
              showWhen={!!item.startAt}
              showOverdueDuration={isOverdueItem(item)}
              {onSelect}
              {onQuickAction}
              {onLongPress}
              {onAssignProject}
            />
          {/each}
        </ul>
      {/if}
    {:else if segment === 'done'}
      {#if doneItems.length === 0}
        <p class="text-muted-foreground px-4 py-8 text-center text-sm">
          {m.graph_timeline_done_empty()}
        </p>
      {:else}
        <ul>
          {#each doneItems as item (item.id)}
            <TemporalTimelineTaskRow
              {item}
              {selectedItemId}
              {updatingEventId}
              {timeZone}
              showWhen={!!item.startAt}
              {onSelect}
              {onQuickAction}
              {onLongPress}
              {onAssignProject}
            />
          {/each}
        </ul>
      {/if}
    {:else if overdueItems.length === 0}
      <p class="text-muted-foreground px-4 py-8 text-center text-sm">
        {m.graph_timeline_overdue_empty()}
      </p>
    {:else}
      <ul>
        {#each overdueItems as item (item.id)}
          <TemporalTimelineTaskRow
            {item}
            {selectedItemId}
            {updatingEventId}
            {timeZone}
            showWhen={!!item.startAt}
            showOverdueDuration
            {onSelect}
            {onQuickAction}
            {onLongPress}
            {onAssignProject}
          />
        {/each}
      </ul>
    {/if}
  </div>
</div>
{/if}
