<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import type { PageData } from './$types'
  import { onMount } from 'svelte'
  import { SvelteURLSearchParams } from 'svelte/reactivity'
  import { afterNavigate, goto, invalidateAll } from '$app/navigation'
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
  import { rememberedParams } from '$lib/stores/remembered-view'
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
   * Board · list · timeline and the person filter come back when I return (owner 2026-12-21). The
   * date range is not remembered: its presets are fixed dates, so "Last week" would go stale.
   */
  const remembered = rememberedParams('memory-projects', ['view', 'who'])
  afterNavigate(() => {
    if (isLegacyTodosHash(location.hash)) return
    const search = remembered.restore(page.url)
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()d; only the query is appended
    if (search) void goto(`${resolve('/m/memory/projects')}${search}${location.hash}`, { replaceState: true, noScroll: true, keepFocus: true })
  })

  /**
   * Links sent before the Tasks tab (notifications, emails, a browser that cached the old 308 from
   * /m/memory/tasks) point at this page's former todos: #todos, #own, #assigned, #assigned-<id>.
   * They land on Tasks with their query (?event=, ?segment=) and anchor. Client-side, so a cached
   * redirect for /m/memory/tasks itself is never asked again.
   */
  onMount(() => {
    const hash = location.hash
    if (isLegacyTodosHash(hash)) {
      const anchor = hash.startsWith('#assigned-') ? hash : ''
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- the path is resolve()d; query and anchor are appended
      void goto(`${resolve('/m/memory/tasks')}${location.search}${anchor}`, { replaceState: true })
    }
  })

  function isLegacyTodosHash(hash: string): boolean {
    return hash === '#todos' || hash === '#own' || hash === '#assigned' || hash.startsWith('#assigned-')
  }

  async function navigateWithParams(
    mutate: (params: SvelteURLSearchParams) => void,
    replaceState = false,
  ) {
    const query = new SvelteURLSearchParams(page.url.search)
    mutate(query)
    remembered.save(query)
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

<div class="flex w-full min-w-0 flex-col gap-4 px-4 pt-4 pb-16 sm:gap-5 sm:px-6">
  <div class="flex items-center justify-between gap-3">
    <!-- Names what follows (the team chips); the area's title already says "Projects". -->
    <Heading level={2} id="team-title" class="text-foreground">{m.projects_team_title()}</Heading>
    <!-- The dial has no visible box: its words, not its padding, end at the page's right edge. -->
    <div class="-mr-3">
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

  <TeamStrip team={data.team} selected={data.who} onselect={(id) => void setParam('who', id)} />
  <CompanyProjects
    projects={data.projects}
    boardOrder={data.boardOrder}
    {view}
    who={data.who}
    viewerId={data.user.id}
    people={data.team.rows}
    onview={(v: BoardView) => void setParam('view', v === DEFAULT_BOARD_VIEW ? null : v)}
    onwho={(id) => void setParam('who', id)}
    onchanged={invalidateAll}
  />
</div>
