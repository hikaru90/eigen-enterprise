<script lang="ts">
  import { resolve } from '$app/paths'
  import { onMount } from 'svelte'
  import { KeptRead } from '$lib/dashboard/kept-read.svelte'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyProject, CompanyProjects } from '$lib/server/memory/company-projects'

  /**
   * The company at a glance (the dashboard's Projects tile, owner 2026-12-20): three readings in one
   * shape — how many projects are moving, what got closed this week, the next date — then the leading
   * projects with their progress and next step. Nothing moves, nothing is decoration. A client of
   * memory.company_projects (GET /api/memory/company-projects), read after mount so it never holds up
   * the dashboard, and kept for the tab when the dashboard hands its read in (`kept`). Every number is an observation, counted here (structure, no model).
   */
  let {
    live = false,
    endpoint = '/api/memory/company-projects',
    kept = null,
  }: {
    live?: boolean
    endpoint?: string
    /** The tab's kept read (lib/dashboard/dashboard-reads.svelte.ts): a revisit shows its last answer at once. */
    kept?: KeptRead<CompanyProjects> | null
  } = $props()

  type Phase = { kind: 'loading' } | { kind: 'view'; projects: CompanyProject[] } | { kind: 'error'; message: string }
  // svelte-ignore state_referenced_locally
  const read = kept ?? new KeptRead<CompanyProjects>(endpoint)
  const phase = $derived<Phase>(
    read.error
      ? { kind: 'error', message: read.error.said ?? m.dashboard_glance_error() }
      : read.value
        ? { kind: 'view', projects: read.value.projects }
        : { kind: 'loading' },
  )

  const load = (): Promise<void> => read.refresh()
  onMount(() => {
    if (live) void read.ensure()
  })

  const MOVING = new Set(['active', 'waiting', 'stalled'])
  const todayIso = new Date().toISOString().slice(0, 10)
  const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
  const day = (iso: string) => dayFormat.format(new Date(`${iso.slice(0, 10)}T12:00:00`))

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
        ...p.milestones
          .filter((ms) => !ms.done && ms.date && ms.date.slice(0, 10) >= todayIso)
          .map((ms) => ({ label: ms.label, date: ms.date!, project: p.label })),
        ...(p.deadline && p.deadline.slice(0, 10) >= todayIso ? [{ label: m.dashboard_glance_deadline(), date: p.deadline, project: p.label }] : []),
      ])
      .sort((a, b) => a.date.localeCompare(b.date))
    return dates[0] ?? null
  }
</script>

<!-- One reading: a quiet label, the value, one line under it. All three share this shape — in the
     dashboard's own font and text scale (owner 2026-12-21: no display figures, no second font). -->
{#snippet stat(label: string, value: string, sub: string, testid: string)}
  <div class="min-w-0">
    <dt class="type-small text-(--tiles-soft)">{label}</dt>
    <dd class="mt-1 type-section tabular-nums" data-testid={testid}>{value}</dd>
    <dd class="mt-0.5 type-small wrap-break-word text-(--tiles-soft)">{sub}</dd>
  </div>
{/snippet}

<div class="flex min-w-0 flex-col gap-6" data-testid="dashboard-company-glance">
  {#if phase.kind === 'loading'}
    <!-- The final shape: three readings, four projects. -->
    <div class="flex min-w-0 flex-col gap-6" role="status" aria-busy="true" data-testid="dashboard-glance-loading">
      <span class="sr-only">{m.dashboard_glance_loading()}</span>
      <div class="grid min-w-0 grid-cols-1 gap-x-10 gap-y-4 @md:grid-cols-3" aria-hidden="true">
        {#each [0, 1, 2] as i (i)}<Skeleton class="h-16 bg-(--tiles-track)" />{/each}
      </div>
      <div class="grid min-w-0 grid-cols-1 gap-x-10 gap-y-7 @xl:grid-cols-2" aria-hidden="true">
        {#each [0, 1, 2, 3] as i (i)}<Skeleton class="h-16 bg-(--tiles-track)" />{/each}
      </div>
    </div>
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
    <dl class="grid min-w-0 grid-cols-1 gap-x-10 gap-y-4 @md:grid-cols-3" data-testid="dashboard-glance-figures">
      {@render stat(m.dashboard_glance_active(), String(projects.length), m.dashboard_glance_active_sub({ stalled, waiting }), 'dashboard-glance-active')}
      {@render stat(m.dashboard_glance_closed(), m.dashboard_glance_closed_value({ count: closed }), m.dashboard_glance_closed_sub({ projects: closedIn }), 'dashboard-glance-closed')}
      {#if next}
        {@render stat(m.dashboard_glance_next(), day(next.date), `${next.label} · ${next.project}`, 'dashboard-glance-next')}
      {:else}
        {@render stat(m.dashboard_glance_next(), '—', m.dashboard_glance_next_none(), 'dashboard-glance-next-none')}
      {/if}
    </dl>

    {#if projects.length === 0}
      <p class="type-body text-(--tiles-soft)" data-testid="dashboard-glance-empty">{m.dashboard_glance_empty()}</p>
    {:else}
      <ul class="grid min-w-0 grid-cols-1 gap-x-10 gap-y-7 @xl:grid-cols-2" data-testid="dashboard-glance-projects">
        {#each projects.slice(0, 4) as p (p.id)}
          {@const pct = p.tasks.total > 0 ? Math.round((p.tasks.done / p.tasks.total) * 100) : 0}
          <!-- An odd last one takes the whole row: no empty half beside it. -->
          <li class="min-w-0 @xl:last:odd:col-span-2" data-testid="dashboard-glance-project" data-group={p.gtdGroup}>
            <a href={resolve('/m/memory/projects')} class="group flex min-w-0 flex-col gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span class="flex min-w-0 items-baseline justify-between gap-3">
                <span class="min-w-0 type-label wrap-break-word group-hover:underline group-hover:underline-offset-2">{p.label}</span>
                <span class="shrink-0 type-small text-(--tiles-soft) tabular-nums" title={m.dashboard_glance_tasks({ done: p.tasks.done, total: p.tasks.total })}
                  >{p.tasks.done}/{p.tasks.total}</span
                >
              </span>
              <!-- Progress: a thin, still bar (done / all tasks). -->
              <span class="relative h-1 overflow-hidden rounded-full bg-(--tiles-track)" aria-hidden="true">
                <span class="absolute inset-y-0 left-0 rounded-full bg-(--tiles-bar)" style="width: {pct}%"></span>
              </span>
              <span class="text-sm wrap-break-word text-(--tiles-soft)">
                {p.nextAction ? p.nextAction.title : m.dashboard_glance_no_step()}{#if p.deadline}{` · ${day(p.deadline)}`}{/if}
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>
