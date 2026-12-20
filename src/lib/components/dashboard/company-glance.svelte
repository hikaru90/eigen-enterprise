<script lang="ts">
  import type { SubmitFunction } from '@sveltejs/kit'
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import { onMount } from 'svelte'
  import type { PatternToolView } from '$lib/kernel/pattern-tools'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyProject, CompanyProjects } from '$lib/server/memory/company-projects'

  /**
   * The company at a glance (the dashboard's Projects tile, owner 2026-12-20): how many projects
   * are moving, what got closed this week, what date comes next, the leading projects with their
   * progress, and this week's activity by part of the app — numbers first, every one an observation.
   * Clients of memory.company_projects (GET /api/memory/company-projects, fetched on mount so it never
   * holds up the dashboard) and dashboard.patterns (the digest the dashboard already loaded); Refresh
   * posts the page's ?/patternsRefresh action (dashboard.patterns_refresh). Replaces the former
   * "What's happening" card: its observations, Refresh and "Written …" live on here.
   */
  let {
    patterns,
    live = false,
    endpoint = '/api/memory/company-projects',
    action = '?/patternsRefresh',
  }: { patterns: PatternToolView; live?: boolean; endpoint?: string; action?: string } = $props()

  type Phase = { kind: 'loading' } | { kind: 'view'; projects: CompanyProject[] } | { kind: 'error'; message: string }
  let phase = $state<Phase>({ kind: 'loading' })

  async function load(): Promise<void> {
    phase = { kind: 'loading' }
    try {
      const res = await fetch(endpoint)
      const body = (await res.json().catch(() => null)) as CompanyProjects | { error?: string } | null
      if (!res.ok || !body || 'error' in body) {
        phase = { kind: 'error', message: (body && 'error' in body && body.error) || m.dashboard_glance_error() }
        return
      }
      phase = { kind: 'view', projects: (body as CompanyProjects).projects }
    } catch {
      phase = { kind: 'error', message: m.dashboard_glance_error() }
    }
  }
  onMount(() => {
    if (live) void load()
  })

  const MOVING = new Set(['active', 'waiting', 'stalled'])
  const todayIso = new Date().toISOString().slice(0, 10)
  const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
  const day = (iso: string) => dayFormat.format(new Date(`${iso}T12:00:00`))

  /** Focus first (the person's ranking), then the Roadmap, then whatever closed the most this week. */
  function lead(projects: CompanyProject[]): CompanyProject[] {
    return projects
      .filter((p) => MOVING.has(p.gtdGroup))
      .sort(
        (a, b) =>
          (a.focusRank ?? Infinity) - (b.focusRank ?? Infinity) ||
          Number(b.roadmap) - Number(a.roadmap) ||
          b.closedThisWeek - a.closedThisWeek,
      )
  }

  /** The next dated thing among moving projects: an open milestone or a deadline, today or later. */
  function nextDate(projects: CompanyProject[]): { label: string; date: string; project: string } | null {
    const dates = projects
      .filter((p) => MOVING.has(p.gtdGroup))
      .flatMap((p) => [
        ...p.milestones.filter((ms) => !ms.done && ms.date && ms.date >= todayIso).map((ms) => ({ label: ms.label, date: ms.date!, project: p.label })),
        ...(p.deadline && p.deadline >= todayIso ? [{ label: m.dashboard_glance_deadline(), date: p.deadline, project: p.label }] : []),
      ])
      .sort((a, b) => a.date.localeCompare(b.date))
    return dates[0] ?? null
  }

  /** This week's activity by part of the app: summed counts, largest first (structure, no model). */
  const activity = $derived.by(() => {
    const byModule = new Map<string, number>()
    const people = new Set<string>()
    for (const item of patterns.items) {
      people.add(item.personId)
      if (item.kind !== 'activity') continue
      byModule.set(item.moduleLabel, (byModule.get(item.moduleLabel) ?? 0) + item.count)
    }
    const rows = [...byModule].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count).slice(0, 5)
    const max = Math.max(1, ...rows.map((r) => r.count))
    return { rows: rows.map((r) => ({ ...r, value: Math.round((r.count / max) * 100) })), people: people.size }
  })

  let showAll = $state(false)
  const OBSERVATIONS_SHOWN = 3
  const observations = $derived(showAll ? patterns.items : patterns.items.slice(0, OBSERVATIONS_SHOWN))

  let refreshing = $state(false)
  let refreshError = $state<string | null>(null)
  const onRefresh: SubmitFunction = () => {
    refreshing = true
    refreshError = null
    return async ({ result, update }) => {
      refreshing = false
      if (result.type === 'failure') {
        const message = (result.data as { error?: unknown } | undefined)?.error
        refreshError = typeof message === 'string' ? message : m.dashboard_patterns_refresh_error()
        return
      }
      if (result.type === 'error') {
        refreshError = result.error instanceof Error ? result.error.message : String(result.error)
        return
      }
      await update()
    }
  }
  const since = $derived(
    patterns.createdAt
      ? new Date(patterns.createdAt).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      : null,
  )
  const quietPill =
    'inline-flex h-7 shrink-0 items-center rounded-full bg-(--tiles-raised) px-3 text-[13px] outline-none hover:bg-(--tiles-track) focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'
</script>

<div class="flex min-w-0 flex-col gap-6" data-testid="dashboard-company-glance">
  {#if phase.kind === 'loading'}
    <p class="tile-sub" data-testid="dashboard-glance-loading">{m.dashboard_glance_loading()}</p>
  {:else if phase.kind === 'error'}
    <p class="text-sm text-destructive" role="alert" data-testid="dashboard-glance-error">
      {phase.message}
      <button type="button" class="ml-1 underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring" onclick={() => void load()}
        >{m.dashboard_try_again()}</button
      >
    </p>
  {:else}
    {@const projects = lead(phase.projects)}
    {@const stalled = projects.filter((p) => p.gtdGroup === 'stalled').length}
    {@const waiting = projects.filter((p) => p.gtdGroup === 'waiting').length}
    {@const closed = phase.projects.reduce((sum, p) => sum + p.closedThisWeek, 0)}
    {@const closedIn = phase.projects.filter((p) => p.closedThisWeek > 0).length}
    {@const next = nextDate(phase.projects)}
    <!-- The figures: one reading each, light and large. -->
    <div class="grid min-w-0 grid-cols-1 gap-x-6 gap-y-5 @md:grid-cols-3" data-testid="dashboard-glance-figures">
      <div class="min-w-0">
        <p class="tile-sub">{m.dashboard_glance_active()}</p>
        <p class="tile-figure mt-2" data-testid="dashboard-glance-active">{projects.length}</p>
        <p class="tile-sub mt-2">{m.dashboard_glance_active_sub({ stalled, waiting })}</p>
      </div>
      <div class="min-w-0">
        <p class="tile-sub">{m.dashboard_glance_closed()}</p>
        <p class="tile-figure mt-2" data-testid="dashboard-glance-closed">{closed}</p>
        <p class="tile-sub mt-2">{m.dashboard_glance_closed_sub({ projects: closedIn })}</p>
      </div>
      <div class="min-w-0">
        <p class="tile-sub">{m.dashboard_glance_next()}</p>
        {#if next}
          <p class="tile-title mt-2 wrap-break-word" data-testid="dashboard-glance-next">{next.label}</p>
          <p class="tile-mono mt-1 wrap-break-word">{day(next.date)} · {next.project}</p>
        {:else}
          <p class="tile-sub mt-2" data-testid="dashboard-glance-next-none">{m.dashboard_glance_next_none()}</p>
        {/if}
      </div>
    </div>

    <!-- The leading projects: progress as a meter, the next step underneath. -->
    {#if projects.length === 0}
      <p class="tile-sub" data-testid="dashboard-glance-empty">{m.dashboard_glance_empty()}</p>
    {:else}
      <ul class="grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 @xl:grid-cols-2" data-testid="dashboard-glance-projects">
        {#each projects.slice(0, 4) as p (p.id)}
          {@const pct = p.tasks.total > 0 ? Math.round((p.tasks.done / p.tasks.total) * 100) : 0}
          <li class="min-w-0" data-testid="dashboard-glance-project" data-group={p.gtdGroup}>
            <a href={resolve('/m/memory/projects')} class="group flex min-w-0 flex-col gap-2 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span class="flex min-w-0 items-baseline justify-between gap-3">
                <span class="min-w-0 text-[15px] leading-snug wrap-break-word group-hover:underline group-hover:underline-offset-2">{p.label}</span>
                <span class="tile-mono shrink-0" title={m.dashboard_glance_tasks({ done: p.tasks.done, total: p.tasks.total })}
                  >{p.tasks.done}/{p.tasks.total}</span
                >
              </span>
              <span class="tile-meter {p.closedThisWeek > 0 ? 'tile-meter-live' : ''}" style="--value: {pct}" aria-hidden="true"></span>
              <span class="tile-sub wrap-break-word">
                {p.nextAction ? p.nextAction.title : m.dashboard_glance_no_step()}{#if p.deadline}<span class="tile-mono"> · {day(p.deadline)}</span>{/if}
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  <!-- This week: activity by part of the app, then what the brain observed (What's happening). -->
  <div class="flex min-w-0 flex-col gap-3 border-t border-(--tiles-track) pt-5" data-testid="dashboard-patterns">
    <div class="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <p class="tile-sub">
        {m.dashboard_patterns_title()}{#if activity.people > 0}<span> · {m.dashboard_glance_week_people({ count: activity.people })}</span>{/if}
      </p>
      <form method="POST" {action} use:enhance={onRefresh} class="flex">
        <button type="submit" class={quietPill} disabled={refreshing} data-testid="dashboard-patterns-refresh"
          >{refreshing ? m.dashboard_patterns_refreshing() : m.dashboard_patterns_refresh()}</button
        >
      </form>
    </div>
    {#if patterns.items.length === 0}
      <p class="tile-sub" data-testid="dashboard-patterns-empty">
        {patterns.digestId ? m.dashboard_patterns_empty() : m.dashboard_patterns_no_digest()}
      </p>
    {:else}
      {#if activity.rows.length > 0}
        <ul class="grid max-w-xl min-w-0 grid-cols-[minmax(0,auto)_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5" data-testid="dashboard-glance-activity">
          {#each activity.rows as row (row.label)}
            <li class="contents">
              <span class="min-w-0 text-sm wrap-break-word">{row.label}</span>
              <span class="tile-meter" style="--value: {row.value}" aria-hidden="true"></span>
              <span class="tile-mono text-right">{row.count}</span>
            </li>
          {/each}
        </ul>
      {/if}
      <ul class="flex min-w-0 flex-col gap-1.5" data-testid="dashboard-patterns-items">
        {#each observations as item (item.id)}
          <li class="text-sm leading-snug wrap-break-word text-(--tiles-soft)" data-testid="dashboard-patterns-item">
            {#if item.kind === 'recurring'}<span class="tile-pill mr-1.5 h-5 px-2">{m.dashboard_patterns_recurring()}</span>{/if}{item.text}
          </li>
        {/each}
      </ul>
      {#if patterns.items.length > OBSERVATIONS_SHOWN}
        <button
          type="button"
          class="self-start text-[13px] text-(--tiles-soft) underline underline-offset-2 outline-none hover:text-(--tiles-ink) focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={showAll}
          onclick={() => (showAll = !showAll)}
          data-testid="dashboard-patterns-more"
          >{showAll ? m.dashboard_glance_show_less() : m.dashboard_glance_show_all({ count: patterns.items.length })}</button
        >
      {/if}
    {/if}
    {#if since}
      <p class="tile-mono">{m.dashboard_patterns_written({ since })}</p>
    {/if}
    {#if refreshError}
      <p class="text-[13px] text-destructive" role="alert" data-testid="dashboard-patterns-error">{refreshError}</p>
    {/if}
  </div>
</div>
