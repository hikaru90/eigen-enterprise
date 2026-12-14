<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { SvelteURLSearchParams } from 'svelte/reactivity'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { boardViewOf, type BoardView } from '$lib/memory/projects-board'
  import {
    applyProjectsDateRangeParams,
    projectsDateRangeKey,
  } from '$lib/memory/projects-date-range'
  import type { TimelineDateRangeValue } from '$lib/memory/timeline-date-range'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import TimelineDateRangeDial from '../../../../timeline/timeline-date-range-dial.svelte'
  import TimelineShell from '../../../../timeline/timeline-shell.svelte'
  import AssignedTasks from './assigned-tasks.svelte'
  import CompanyProjects from './company-projects.svelte'
  import MyWorkList from './my-work-list.svelte'
  import TeamStrip from './team-strip.svelte'

  /**
   * Projects (plan/phase-projects-gtd.md, "The page"): one top-right datepicker applies to
   * everything — team overview, company projects, external work (handovers, follow-ups,
   * reminders), assigned tasks, and my todos (with inline Mark done and inline Assign).
   */
  let { data, form }: { data: PageData; form: ActionData } = $props()

  const initialEventId = $derived(page.url.searchParams.get('event'))
  const view = $derived(boardViewOf(page.url.searchParams.get('view')))
  const dateRangeKey = $derived(projectsDateRangeKey(data.dateRange))
  const formError = $derived.by(() => {
    const shown = shownErrorOf(form)
    return shown && form && 'taskId' in form && typeof form.taskId === 'string'
      ? { taskId: form.taskId, ...shown }
      : null
  })
  // Done tasks already acknowledged are closed (AssignedTasks hides them): no empty band for them.
  const hasAssigned = $derived(
    [...data.assigned.assignedToMe, ...data.assigned.assignedByMe].some(
      (t) => t.status !== 'done' || t.update !== null,
    ),
  )
  const hasExternalWork = $derived(
    data.myWork.items.length > 0 || data.myWork.unavailable.length > 0,
  )

  async function navigateWithParams(
    mutate: (params: SvelteURLSearchParams) => void,
    replaceState = false,
  ) {
    const query = new SvelteURLSearchParams(page.url.search)
    mutate(query)
    const search = query.toString()
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()d; only the query is appended
    await goto(`${resolve('/m/memory/projects')}${search ? `?${search}` : ''}`, {
      noScroll: true,
      keepFocus: true,
      replaceState,
    })
  }

  /** View and filter are URL state; the server reloads the projects for ?who=. */
  async function setParam(key: 'view' | 'who', value: string | null) {
    await navigateWithParams((query) => {
      if (value === null) query.delete(key)
      else query.set(key, value)
    }, key === 'view')
  }

  /** Top-right datepicker is URL state so one server load scopes Team, Projects and Todos. */
  async function setDateRange(next: TimelineDateRangeValue) {
    await navigateWithParams((query) => {
      applyProjectsDateRangeParams(query, next)
    })
  }
</script>

<svelte:head><title>{docTitle(m.memory_tab_projects(), m.projects_title())}</title></svelte:head>

<div class="flex w-full min-w-0 flex-col gap-6 px-4 pt-4 pb-16 sm:px-8">
  <div class="flex items-center justify-between gap-3">
    <h2 class="text-base font-semibold text-foreground">{m.projects_title()}</h2>
    <TimelineDateRangeDial
      from={data.dateRange.from}
      to={data.dateRange.to}
      includeUndated={data.dateRange.includeUndated}
      label={data.dateRange.label}
      timeZone={data.preferredTimezone}
      onChange={(next) => void setDateRange(next)}
    />
  </div>

  <LightningCard />
  <TeamStrip team={data.team} selected={data.who} onselect={(id) => void setParam('who', id)} />
  <CompanyProjects
    projects={data.projects}
    {view}
    who={data.who}
    viewerId={data.user.id}
    people={data.team.rows}
    onview={(v: BoardView) => void setParam('view', v === 'list' ? null : v)}
    onwho={(id) => void setParam('who', id)}
    onchanged={invalidateAll}
  />

  <section
    id="todos"
    class="flex min-w-0 scroll-mt-4 flex-col gap-4 pt-2"
    aria-labelledby="todos-title"
    data-testid="projects-todos"
  >
    <div class="flex items-baseline justify-between gap-3">
      <h2 id="todos-title" class="text-sm font-medium text-foreground">
        {m.projects_todos_title()}
      </h2>
      {#if !hasExternalWork}
        <a
          href={resolve('/m/memory/reminders')}
          class="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          data-testid="my-work-reminders">{m.my_work_manage_reminders()}</a
        >
      {/if}
    </div>

    {#if hasExternalWork}
      <MyWorkList myWork={data.myWork} />
    {/if}

    {#if hasAssigned}
      <!-- Tasks assigned between members: shared with one colleague, not part of your private Memory. -->
      <AssignedTasks assigned={data.assigned} {formError} />
    {/if}

    <div id="own" class="min-w-0">
      {#key dateRangeKey}
        <TimelineShell
          mode="tasks"
          embedded
          {initialEventId}
          prefetchedSource={data.prefetchedTimeline}
          prefetchedAuthorScope={data.prefetchedAuthorScope}
          initialDateRange={data.dateRange}
          userTimeZone={data.preferredTimezone}
          userName={data.user.name}
          eventNotificationsEnabled={data.eventNotificationsEnabled}
          eventReminderLeadMinutes={data.eventReminderLeadMinutes}
          initialSegment={page.url.searchParams.get('segment') === 'overdue' ? 'overdue' : null}
          onMutated={invalidateAll}
        />
      {/key}
    </div>
  </section>
</div>
