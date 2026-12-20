<script lang="ts">
  import type { PageData } from './$types'
  import { onMount } from 'svelte'
  import { SvelteURLSearchParams } from 'svelte/reactivity'
  import { goto, invalidateAll } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import {
    boardViewOf,
    DEFAULT_BOARD_VIEW,
    type BoardView,
  } from '$lib/memory/projects-board'
  import { applyProjectsDateRangeParams } from '$lib/memory/projects-date-range'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import type { TimelineDateRangeValue } from '$lib/memory/timeline-date-range'
  import TimelineDateRangeDial from '../../../../timeline/timeline-date-range-dial.svelte'
  import CompanyProjects from './company-projects.svelte'
  import TeamStrip from './team-strip.svelte'

  /**
   * Projects (plan/phase-projects-gtd.md, "The page"; owner 2026-12-20: Projects · Tasks tabs):
   * the team chips, then every project I may see as a board, list or timeline. One top-right
   * datepicker scopes both. My tasks — own, assigned, from other places — are the Tasks tab.
   */
  let { data }: { data: PageData } = $props()

  const view = $derived(boardViewOf(page.url.searchParams.get('view')))

  /**
   * Links sent before the Tasks tab (notifications, emails, a browser that cached the old 308 from
   * /m/memory/tasks) point at this page's former todos: #todos, #own, #assigned, #assigned-<id>.
   * They land on Tasks with their query (?event=, ?segment=) and anchor. Client-side, so a cached
   * redirect for /m/memory/tasks itself is never asked again.
   */
  onMount(() => {
    const hash = location.hash
    if (hash === '#todos' || hash === '#own' || hash === '#assigned' || hash.startsWith('#assigned-')) {
      const anchor = hash.startsWith('#assigned-') ? hash : ''
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()d; query and anchor are appended
      void goto(`${resolve('/m/memory/tasks')}${location.search}${anchor}`, { replaceState: true })
    }
  })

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

  /** Top-right datepicker is URL state so one server load scopes Team and Projects. */
  async function setDateRange(next: TimelineDateRangeValue) {
    await navigateWithParams((query) => {
      applyProjectsDateRangeParams(query, next)
    })
  }
</script>

<svelte:head><title>{docTitle(m.memory_tab_projects(), m.projects_title())}</title></svelte:head>

<div class="flex w-full min-w-0 flex-col gap-5 px-4 pt-4 pb-16 sm:px-6">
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

  <TeamStrip team={data.team} selected={data.who} onselect={(id) => void setParam('who', id)} />
  <CompanyProjects
    projects={data.projects}
    {view}
    who={data.who}
    viewerId={data.user.id}
    people={data.team.rows}
    onview={(v: BoardView) => void setParam('view', v === DEFAULT_BOARD_VIEW ? null : v)}
    onwho={(id) => void setParam('who', id)}
    onchanged={invalidateAll}
  />
</div>
