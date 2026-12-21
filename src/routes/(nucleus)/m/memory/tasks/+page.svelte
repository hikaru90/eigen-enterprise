<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- other-place hrefs come from memory.my_work (app paths, some with a #fragment) */
  import type { MyWorkSource } from '../../../../../lib/core-modules/memory/my-work-tools'
  import type { ActionData, PageData } from './$types'
  import { SvelteURLSearchParams } from 'svelte/reactivity'
  import { afterNavigate, goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import {
    applyProjectsDateRangeParams,
    projectsDateRangeKey,
  } from '$lib/memory/projects-date-range'
  import { assignedTaskRows, externalTaskRows, segmentOf, type TaskExtraRow } from '$lib/memory/task-rows'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import { rememberedParams } from '$lib/stores/remembered-view'
  import TimelineDateRangeDial, {
    type TimelineDateRangeValue,
  } from '../../../../timeline/timeline-date-range-dial.svelte'
  import TimelineShell from '../../../../timeline/timeline-shell.svelte'
  import AssignedTaskRow from './assigned-task-row.svelte'

  /**
   * Memory › Tasks (owner 2026-12-20: a tab of its own next to Projects). One list, grouped by
   * project (then Inbox, dates from notes, other places), over the stores that stay separate
   * underneath: my task thoughts (add, tick, reschedule, file into a project, delete — the timeline's
   * own actions), tasks assigned between members (tick, comment, Got it) and handovers, follow-ups
   * and due reminders (linked to their own pages). To do / Overdue / Done count all of them.
   * "I assigned" shows the tasks I gave someone. One top-right datepicker scopes everything.
   */
  let { data, form }: { data: PageData; form: ActionData } = $props()

  const now = new Date()

  type Scope = 'mine' | 'by_me'
  /**
   * A link to one assigned task (#assigned-<id>: dashboard, notifications, co-worker runs) opens the
   * list where that row is: "I assigned" for a task I gave out, and the task's own segment.
   */
  const targetId = $derived(
    page.url.hash.startsWith('#assigned-') ? decodeURIComponent(page.url.hash.slice('#assigned-'.length)) : null,
  )
  const targetToMe = $derived(data.assigned.assignedToMe.find((t) => t.id === targetId) ?? null)
  const targetByMe = $derived(targetToMe ? null : (data.assigned.assignedByMe.find((t) => t.id === targetId) ?? null))
  const scope = $derived<Scope>(page.url.searchParams.get('scope') === 'by_me' || targetByMe ? 'by_me' : 'mine')
  const initialSegment = $derived.by(() => {
    const asked = page.url.searchParams.get('segment')
    if (asked === 'overdue' || asked === 'done') return asked
    const target = targetToMe ?? targetByMe
    return target ? segmentOf(target.status, target.dueOn, now, data.preferredTimezone) : null
  })
  const initialEventId = $derived(page.url.searchParams.get('event'))
  const dateRangeKey = $derived(projectsDateRangeKey(data.dateRange))
  const formError = $derived.by(() => {
    const shown = shownErrorOf(form)
    return shown && form && 'taskId' in form && typeof form.taskId === 'string'
      ? { taskId: form.taskId, ...shown }
      : null
  })

  const extraRows = $derived<TaskExtraRow[]>(
    scope === 'by_me'
      ? assignedTaskRows(data.assigned.assignedByMe, now, data.preferredTimezone)
      : [
          ...assignedTaskRows(data.assigned.assignedToMe, now, data.preferredTimezone),
          ...externalTaskRows(data.myWork.items, now, data.preferredTimezone),
        ],
  )

  const SOURCE: Record<MyWorkSource, () => string> = {
    own: () => m.my_work_source_own(),
    assigned: () => m.my_work_source_assigned(),
    handover: () => m.my_work_source_handover(),
    follow_up: () => m.my_work_source_follow_up(),
    reminder: () => m.my_work_source_reminder(),
  }
  const SCOPES: Array<{ id: Scope; label: () => string }> = [
    { id: 'mine', label: m.tasks_scope_mine },
    { id: 'by_me', label: m.tasks_scope_by_me },
  ]
  const dayOf = (when: string) =>
    new Date(when.length === 10 ? `${when}T12:00:00` : when).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    })

  /**
   * "Mine · I assigned" comes back when I return (owner 2026-12-21). A link to one task (?event=,
   * #assigned-<id>) picks its own list, so it is left as sent.
   */
  const remembered = rememberedParams('memory-tasks', ['scope'])
  afterNavigate(() => {
    if (page.url.hash.startsWith('#assigned-') || page.url.searchParams.has('event')) return
    const search = remembered.restore(page.url)
    if (search) void goto(`${resolve('/m/memory/tasks')}${search}`, { replaceState: true, noScroll: true, keepFocus: true })
  })

  async function navigateWithParams(mutate: (params: SvelteURLSearchParams) => void, replaceState = false) {
    const query = new SvelteURLSearchParams(page.url.search)
    mutate(query)
    remembered.save(query)
    const search = query.toString()
    await goto(`${resolve('/m/memory/tasks')}${search ? `?${search}` : ''}`, {
      noScroll: true,
      keepFocus: true,
      replaceState,
    })
  }

  async function setScope(next: Scope) {
    await navigateWithParams((query) => {
      if (next === 'mine') query.delete('scope')
      else query.set('scope', next)
    }, true)
  }

  /** Top-right datepicker is URL state so one server load scopes every store. */
  async function setDateRange(next: TimelineDateRangeValue) {
    await navigateWithParams((query) => {
      applyProjectsDateRangeParams(query, next)
    })
  }
</script>

<svelte:head><title>{docTitle(m.memory_tab_tasks(), m.projects_title())}</title></svelte:head>

{#snippet scopeToggle()}
  <div class="flex w-fit shrink-0 gap-0.5 rounded-full bg-muted p-1" role="group" aria-label={m.tasks_scope_label()}>
    {#each SCOPES as s (s.id)}
      <button
        type="button"
        class="rounded-full px-3 py-1 text-xs whitespace-nowrap {scope === s.id
          ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
          : 'text-muted-foreground hover:text-foreground'}"
        aria-pressed={scope === s.id}
        data-testid="tasks-scope-{s.id}"
        onclick={() => void setScope(s.id)}>{s.label()}</button
      >
    {/each}
  </div>
{/snippet}

{#snippet extraRow(row: TaskExtraRow)}
  {#if row.kind === 'assigned'}
    <AssignedTaskRow task={row.task} {formError} />
  {:else}
    <li
      role="option"
      aria-selected={false}
      class="border-b border-border last:border-b-0"
      data-testid="my-work-row"
      data-source={row.item.source}
    >
      <a href={row.item.href} class="flex w-full items-start gap-4 py-2 pr-5 pl-5 hover:bg-muted/30">
        <span
          class="mt-0.5 block size-5 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/40"
          aria-hidden="true"
        ></span>
        <span class="flex min-w-0 flex-1 flex-col gap-1 pl-1">
          <span class="text-sm leading-snug wrap-break-word text-foreground">{row.item.title}</span>
          <span class="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span class="rounded-full bg-muted px-1.5 py-px">{SOURCE[row.item.source]()}</span>
            {#if row.item.from}<span>{m.my_work_from({ from: row.item.from })}</span>{/if}
          </span>
        </span>
        {#if row.when}
          <span
            class="shrink-0 pt-0.5 text-xs tabular-nums {row.segment === 'overdue'
              ? 'text-[var(--tone-coral)]'
              : 'text-muted-foreground'}">{dayOf(row.when)}</span
          >
        {/if}
      </a>
    </li>
  {/if}
{/snippet}

<div class="flex w-full min-w-0 flex-col gap-5 px-4 pt-4 pb-16 sm:px-8">
  <div class="flex items-center justify-between gap-3">
    <h1 class="text-base font-semibold text-foreground">{m.memory_tab_tasks()}</h1>
    <div class="flex items-center gap-3">
      <a
        href={resolve('/m/memory/reminders')}
        class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        data-testid="my-work-reminders">{m.my_work_manage_reminders()}</a
      >
      <TimelineDateRangeDial
        from={data.dateRange.from}
        to={data.dateRange.to}
        includeUndated={data.dateRange.includeUndated}
        label={data.dateRange.label}
        timeZone={data.preferredTimezone}
        onChange={(next) => void setDateRange(next)}
      />
    </div>
  </div>

  <LightningCard />

  <section id="todos" class="flex min-w-0 scroll-mt-4 flex-col gap-2" data-testid="projects-todos">
    <div id="own" class="min-w-0">
      {#key dateRangeKey}
        <TimelineShell
          mode="tasks"
          embedded
          grouped
          {extraRows}
          {extraRow}
          hideOwn={scope === 'by_me'}
          toolbar={scopeToggle}
          emptyText={scope === 'by_me' ? m.tasks_by_me_empty() : null}
          {initialEventId}
          prefetchedSource={data.prefetchedTimeline}
          prefetchedAuthorScope={data.prefetchedAuthorScope}
          initialDateRange={data.dateRange}
          userTimeZone={data.preferredTimezone}
          userName={data.user.name}
          eventNotificationsEnabled={data.eventNotificationsEnabled}
          eventReminderLeadMinutes={data.eventReminderLeadMinutes}
          {initialSegment}
          onMutated={invalidateAll}
        />
      {/key}
    </div>
    {#each data.myWork.unavailable as u (u.source)}
      <p class="text-xs text-muted-foreground" data-testid="my-work-unavailable">
        {m.my_work_unavailable({ source: SOURCE[u.source]() })}
      </p>
    {/each}
  </section>
</div>
