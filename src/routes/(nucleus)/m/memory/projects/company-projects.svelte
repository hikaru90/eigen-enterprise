<script lang="ts">
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import PlusIcon from '@lucide/svelte/icons/plus'
  import { resolve } from '$app/paths'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import {
    canMove,
    focusAfter,
    groupForList,
    KANBAN_COLUMNS,
    kanbanColumns,
    timelineLayout,
    type BoardGroup,
    type BoardView,
    type KanbanColumn,
  } from '$lib/memory/projects-board'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyProject } from '$lib/server/memory/company-projects'
  import type { TeamRow } from '$lib/server/memory/team-overview'
  import { markOf } from '$lib/shell/module-tone'
  import TimelineCreateProjectDialog from '../../../../timeline/timeline-create-project-dialog.svelte'

  /**
   * Projects › Company projects (plan/phase-projects-gtd.md, "The page" §3): every project I may see
   * (memory.company_projects) as a GTD list, a kanban or a timeline. View and filter are URL state
   * (?view=, ?who=). Only my own projects change: focus order (memory.set_project_focus) and status
   * (memory.set_project_status); colleagues' are read-only. Stalled = needs you → the coral mark.
   */
  let {
    projects,
    view,
    who,
    viewerId,
    people,
    onview,
    onwho,
    onchanged,
  }: {
    projects: CompanyProject[]
    view: BoardView
    who: string | null
    viewerId: string
    people: TeamRow[]
    onview: (v: BoardView) => void
    onwho: (id: string | null) => void
    onchanged: () => Promise<void>
  } = $props()

  const GROUP_LABEL: Record<BoardGroup, () => string> = {
    stalled: m.projects_group_stalled,
    active: m.projects_group_active,
    waiting: m.projects_group_waiting,
    someday: m.projects_group_someday,
    done: m.projects_group_done,
  }
  const COLUMN_LABEL: Record<KanbanColumn, () => string> = {
    active: m.projects_group_active,
    someday: m.projects_group_someday,
    completed: m.projects_column_done,
  }
  const VIEWS: Array<{ id: BoardView; label: () => string }> = [
    { id: 'list', label: m.projects_view_list },
    { id: 'kanban', label: m.projects_view_kanban },
    { id: 'timeline', label: m.projects_view_timeline },
  ]

  const pictureOf = $derived(new Map(people.map((p) => [p.id, p.picture])))
  const groups = $derived(groupForList(projects))
  const columns = $derived(kanbanColumns(projects))
  const timeline = $derived(timelineLayout(projects, new Date()))
  /** My own active projects in my focus order (the up/down buttons move within it). */
  const ownActive = $derived(
    projects
      .filter((p) => p.owner.id === viewerId && p.status === 'active' && !p.roadmap)
      .sort((a, b) => (a.focusRank ?? Infinity) - (b.focusRank ?? Infinity))
      .map((p) => p.id),
  )
  const personValue = $derived(who && who !== viewerId ? who : '')

  let busy = $state(false)
  let failure = $state<string | null>(null)
  let createOpen = $state(false)
  let dragging = $state<string | null>(null)
  let dropOn = $state<KanbanColumn | null>(null)

  const markClass = (p: CompanyProject) =>
    p.gtdGroup === 'stalled'
      ? 'bg-[var(--tone-coral)]'
      : p.gtdGroup === 'someday' || p.gtdGroup === 'done'
        ? 'bg-muted-foreground/30'
        : `mark mark-${markOf('memory')}`

  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const href = (p: CompanyProject) => resolve(`/m/memory/projects/${p.id}`)

  async function moveFocus(id: string, step: -1 | 1) {
    const to = focusAfter(ownActive, id, step)
    if (!to) return
    busy = true
    failure = null
    try {
      const res = await fetch(`/api/timeline/projects/${encodeURIComponent(id)}/focus`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ afterProjectEntityId: to.after }),
      })
      if (!res.ok) throw new Error(await res.text())
      await onchanged()
    } catch {
      failure = m.graph_timeline_project_focus_error()
    } finally {
      busy = false
    }
  }

  async function setStatus(id: string, status: KanbanColumn) {
    const p = projects.find((x) => x.id === id)
    if (!p || !canMove(p, viewerId) || p.status === status) return
    busy = true
    failure = null
    try {
      const body = new FormData()
      body.set('project_entity_id', id)
      body.set('status', status)
      const res = await fetch('?/status', { method: 'POST', body, headers: { accept: 'application/json' } })
      const result = (await res.json()) as { type: string }
      if (!res.ok || result.type !== 'success') throw new Error(result.type)
      await onchanged()
    } catch {
      failure = m.projects_move_error()
    } finally {
      busy = false
    }
  }

  function drop(col: KanbanColumn) {
    const id = dragging
    dragging = null
    dropOn = null
    if (id) void setStatus(id, col)
  }
</script>

{#snippet mark(p: CompanyProject)}
  <span class="size-2.5 shrink-0 rounded-[3px] {markClass(p)}" aria-hidden="true"></span>
{/snippet}

{#snippet avatars(p: CompanyProject)}
  {#if p.people.length > 0}
    <span class="flex shrink-0 -space-x-1.5" aria-label={m.projects_people()}>
      {#each p.people.slice(0, 4) as person (person.id)}
        <UserAvatar
          name={person.name}
          image={pictureOf.get(person.id) ?? null}
          size="xs"
          round
          class="ring-2 ring-card"
          testid="project-person"
        />
      {/each}
    </span>
  {/if}
{/snippet}

<section aria-labelledby="company-projects-title" data-testid="company-projects">
  <div class="mb-3 flex flex-wrap items-center gap-2">
    <h2 id="company-projects-title" class="mr-auto text-sm font-medium text-foreground">
      {m.projects_company_title()}
    </h2>
    <div class="flex w-fit gap-0.5 rounded-full bg-muted p-1" role="group" aria-label={m.projects_filter_label()}>
      {#each [{ id: null, label: m.projects_filter_everyone() }, { id: viewerId, label: m.projects_filter_me() }] as f (f.id ?? 'all')}
        <button
          type="button"
          class="rounded-full px-3 py-1 text-xs whitespace-nowrap {who === f.id
            ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
            : 'text-muted-foreground hover:text-foreground'}"
          aria-pressed={who === f.id}
          onclick={() => onwho(f.id)}>{f.label}</button
        >
      {/each}
      <select
        class="max-w-[9rem] rounded-full bg-transparent px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring {personValue
          ? 'bg-card font-medium text-foreground'
          : 'text-muted-foreground'}"
        aria-label={m.projects_filter_person()}
        value={personValue}
        onchange={(e) => onwho(e.currentTarget.value || null)}
      >
        <option value="">{m.projects_filter_person()}</option>
        {#each people.filter((p) => p.id !== viewerId) as p (p.id)}
          <option value={p.id}>{p.name}</option>
        {/each}
      </select>
    </div>
    <div class="flex w-fit gap-0.5 rounded-full bg-muted p-1" role="group" aria-label={m.projects_view_label()}>
      {#each VIEWS as v (v.id)}
        <button
          type="button"
          class="rounded-full px-3 py-1 text-xs whitespace-nowrap {view === v.id
            ? 'bg-card font-medium text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]'
            : 'text-muted-foreground hover:text-foreground'}"
          aria-pressed={view === v.id}
          data-testid="projects-view-{v.id}"
          onclick={() => onview(v.id)}>{v.label()}</button
        >
      {/each}
    </div>
    <button
      type="button"
      class="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90"
      onclick={() => (createOpen = true)}
      data-testid="projects-create"
    >
      <PlusIcon class="size-3.5" />{m.graph_timeline_create_project()}
    </button>
  </div>

  {#if failure}
    <p class="mb-2 text-xs text-destructive" role="alert">{failure}</p>
  {/if}

  {#if projects.length === 0}
    <p class="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
      {m.projects_empty()}
    </p>
  {:else if view === 'list'}
    <div class="flex flex-col gap-4" data-testid="projects-list">
      {#each groups as g (g.group)}
        <div>
          <h3 class="mb-1.5 flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
            {GROUP_LABEL[g.group]()} <span class="tabular-nums">{g.projects.length}</span>
          </h3>
          <ul class="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {#each g.projects as p (p.id)}
              {@const mine = ownActive.includes(p.id)}
              <li class="flex items-center gap-2 px-3 py-2.5" data-testid="project-row" data-group={g.group}>
                {@render mark(p)}
                <a href={href(p)} class="grid min-w-0 flex-1 gap-0.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                  <span class="flex min-w-0 items-center gap-1.5">
                    <span class="truncate text-sm text-foreground">{p.label}</span>
                    {#if p.roadmap}
                      <span class="shrink-0 rounded-full bg-muted px-1.5 py-px text-xs text-muted-foreground"
                        >{m.projects_roadmap_badge()}</span
                      >
                    {/if}
                  </span>
                  <span class="min-w-0 truncate text-xs text-muted-foreground">
                    {p.nextAction ? p.nextAction.title : m.projects_no_next()}
                  </span>
                  <span class="flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground">
                    <span class="truncate">{p.owner.name}</span>
                    {@render avatars(p)}
                    {#if p.deadline}<span>{m.projects_due({ date: day(p.deadline) })}</span>{/if}
                    {#if p.closedThisWeek > 0}<span>{m.projects_closed_week({ count: p.closedThisWeek })}</span>{/if}
                  </span>
                </a>
                {#if mine}
                  <span class="flex shrink-0 flex-col">
                    <button
                      type="button"
                      class="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
                      aria-label={m.graph_timeline_project_focus_up({ label: p.label })}
                      disabled={busy || ownActive[0] === p.id}
                      onclick={() => void moveFocus(p.id, -1)}><ArrowUp class="size-3.5" /></button
                    >
                    <button
                      type="button"
                      class="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
                      aria-label={m.graph_timeline_project_focus_down({ label: p.label })}
                      disabled={busy || ownActive.at(-1) === p.id}
                      onclick={() => void moveFocus(p.id, 1)}><ArrowDown class="size-3.5" /></button
                    >
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
      {/each}
    </div>
  {:else if view === 'kanban'}
    <div class="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0" data-testid="projects-kanban">
      <div class="grid min-w-[42rem] grid-cols-3 gap-3">
        {#each KANBAN_COLUMNS as col (col)}
          <div
            class="flex min-h-40 flex-col gap-2 rounded-xl bg-muted/60 p-2 transition-shadow {dropOn === col
              ? 'shadow-[inset_0_0_0_2px_var(--ring)]'
              : ''}"
            role="list"
            aria-label={COLUMN_LABEL[col]()}
            ondragover={(e) => {
              if (dragging) {
                e.preventDefault()
                dropOn = col
              }
            }}
            ondragleave={() => (dropOn = dropOn === col ? null : dropOn)}
            ondrop={(e) => {
              e.preventDefault()
              drop(col)
            }}
          >
            <h3 class="flex items-center gap-2 px-1 pt-1 text-xs font-medium text-muted-foreground">
              {COLUMN_LABEL[col]()} <span class="tabular-nums">{columns[col].length}</span>
            </h3>
            {#each columns[col] as p (p.id)}
              {@const movable = canMove(p, viewerId)}
              <div
                role="listitem"
                class="flex flex-col gap-1.5 rounded-lg border border-border bg-card p-2.5 {movable
                  ? 'cursor-grab active:cursor-grabbing'
                  : ''} {dragging === p.id ? 'opacity-50' : ''}"
                draggable={movable && !busy}
                ondragstart={(e) => {
                  dragging = p.id
                  e.dataTransfer?.setData('text/plain', p.id)
                }}
                ondragend={() => {
                  dragging = null
                  dropOn = null
                }}
                data-testid="kanban-card"
                data-movable={movable}
              >
                <a href={href(p)} class="flex min-w-0 items-center gap-2">
                  {@render mark(p)}
                  <span class="truncate text-sm text-foreground">{p.label}</span>
                </a>
                <span class="truncate text-xs text-muted-foreground">
                  {p.nextAction ? p.nextAction.title : m.projects_no_next()}
                </span>
                <span class="flex items-center gap-2 text-xs text-muted-foreground">
                  <span class="truncate">{p.owner.name}</span>
                  {@render avatars(p)}
                  {#if movable}
                    <select
                      class="ml-auto rounded-full bg-muted px-1.5 py-0.5 text-xs"
                      aria-label={m.projects_move_to({ label: p.label })}
                      value={p.status}
                      disabled={busy}
                      onchange={(e) => void setStatus(p.id, e.currentTarget.value as KanbanColumn)}
                    >
                      {#each KANBAN_COLUMNS as c (c)}<option value={c}>{COLUMN_LABEL[c]()}</option>{/each}
                    </select>
                  {/if}
                </span>
              </div>
            {/each}
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div data-testid="projects-timeline">
      {#if timeline.rows.length > 0}
        <div class="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <div class="relative min-w-[36rem] rounded-xl border border-border bg-card p-3">
            <div class="mb-2 flex justify-between text-xs text-muted-foreground">
              <span>{day(new Date(timeline.startMs).toISOString())}</span>
              <span>{day(new Date(timeline.endMs).toISOString())}</span>
            </div>
            <div class="relative flex flex-col gap-2">
              <div
                class="pointer-events-none absolute inset-y-0 w-px bg-[var(--tone-coral)]/70"
                style="left: calc(9rem + (100% - 9rem) * {timeline.todayPct / 100})"
                title={m.projects_timeline_today()}
              ></div>
              {#each timeline.rows as row (row.project.id)}
                <div class="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-0">
                  <a href={href(row.project)} class="flex min-w-0 items-center gap-1.5 pr-2">
                    {@render mark(row.project)}
                    <span class="truncate text-xs text-foreground">{row.project.label}</span>
                  </a>
                  <div class="relative h-5">
                    <div
                      class="absolute top-1/2 h-2 -translate-y-1/2 rounded-full {row.project.gtdGroup === 'stalled'
                        ? 'bg-[var(--tone-coral)]/35'
                        : 'bg-foreground/15'}"
                      style="left: {row.leftPct}%; width: {row.widthPct}%"
                    ></div>
                    {#each row.milestones as ms, i (i)}
                      <span
                        class="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-foreground/60 {ms.done
                          ? 'bg-foreground/60'
                          : 'bg-card'}"
                        style="left: {ms.pct}%"
                        title={ms.label}
                      ></span>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          </div>
        </div>
      {/if}
      {#if timeline.undated.length > 0}
        <h3 class="mt-4 mb-1.5 px-1 text-xs font-medium text-muted-foreground">{m.projects_timeline_undated()}</h3>
        <ul class="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {#each timeline.undated as p (p.id)}
            <li>
              <a href={href(p)} class="flex items-center gap-2 px-3 py-2">
                {@render mark(p)}
                <span class="truncate text-sm text-foreground">{p.label}</span>
                <span class="ml-auto shrink-0 text-xs text-muted-foreground">{p.owner.name}</span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</section>

<TimelineCreateProjectDialog
  bind:open={createOpen}
  onClose={() => (createOpen = false)}
  onCreated={() => {
    createOpen = false
    void onchanged()
  }}
/>
