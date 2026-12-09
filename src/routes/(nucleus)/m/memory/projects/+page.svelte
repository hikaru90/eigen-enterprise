<script lang="ts">
  import type { ActionData, PageData } from './$types'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import { SvelteURLSearchParams } from 'svelte/reactivity'
  import LightningCard from '$lib/components/memory/lightning-card.svelte'
  import { shownErrorOf } from '$lib/errors/agent-report'
  import { boardViewOf, type BoardView } from '$lib/memory/projects-board'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import TimelineShell from '../../../../timeline/timeline-shell.svelte'
  import AssignedTasks from './assigned-tasks.svelte'
  import CompanyProjects from './company-projects.svelte'
  import MyWorkList from './my-work-list.svelte'
  import TeamStrip from './team-strip.svelte'

  /**
   * Projects (plan/phase-projects-gtd.md, "The page"): Lightning, the team, the company's projects
   * (list / kanban / timeline, ?view= and ?who=), then my todos — what the Tasks tab showed
   * (/m/memory/tasks redirects to #todos).
   */
  let { data, form }: { data: PageData; form: ActionData } = $props()

  const initialEventId = $derived(page.url.searchParams.get('event'))
  const view = $derived(boardViewOf(page.url.searchParams.get('view')))
  const formError = $derived.by(() => {
    const shown = shownErrorOf(form)
    return shown && form && 'taskId' in form && typeof form.taskId === 'string' ? { taskId: form.taskId, ...shown } : null
  })
  // Done tasks already acknowledged are closed (AssignedTasks hides them): no empty band for them.
  const hasAssigned = $derived(
    [...data.assigned.assignedToMe, ...data.assigned.assignedByMe].some(
      (t) => t.status !== 'done' || t.update !== null,
    ),
  )

  /** View and filter are URL state; the server reloads the projects for ?who=. */
  async function setParam(key: 'view' | 'who', value: string | null) {
    const query = new SvelteURLSearchParams(page.url.search)
    if (value === null) query.delete(key)
    else query.set(key, value)
    const search = query.toString()
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()d; only the query is appended
    await goto(`${resolve('/m/memory/projects')}${search ? `?${search}` : ''}`, {
      noScroll: true,
      keepFocus: true,
      replaceState: key === 'view',
    })
  }
</script>

<svelte:head><title>{docTitle(m.memory_tab_projects(), m.projects_title())}</title></svelte:head>

<div class="flex w-full min-w-0 flex-col gap-6 px-4 pt-4 sm:px-8">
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
</div>

<section id="todos" class="mt-8 flex scroll-mt-4 flex-col" aria-labelledby="todos-title" data-testid="projects-todos">
  <h2 id="todos-title" class="px-4 text-sm font-medium text-foreground sm:px-8">{m.projects_todos_title()}</h2>
  <!-- Everything assigned to me first (wish b3333130): the overview, each row linking to where it lives. -->
  <div class="w-full shrink-0 px-4 pt-3 sm:px-8">
    <MyWorkList myWork={data.myWork} />
  </div>
  {#if hasAssigned}
    <!-- Tasks assigned between members: shared with one colleague, not part of your private Memory. -->
    <div class="w-full shrink-0 px-4 pt-4 sm:px-8">
      <AssignedTasks assigned={data.assigned} {formError} />
    </div>
  {/if}
  <div class="flex min-h-[70dvh] flex-1 flex-col overflow-hidden">
    <TimelineShell
      mode="tasks"
      {initialEventId}
      prefetchedSource={data.prefetchedTimeline}
      prefetchedAuthorScope={data.prefetchedAuthorScope}
      userTimeZone={data.preferredTimezone}
      userName={data.user.name}
      eventNotificationsEnabled={data.eventNotificationsEnabled}
      eventReminderLeadMinutes={data.eventReminderLeadMinutes}
      initialSegment={page.url.searchParams.get('segment') === 'overdue' ? 'overdue' : null}
    />
  </div>
</section>
