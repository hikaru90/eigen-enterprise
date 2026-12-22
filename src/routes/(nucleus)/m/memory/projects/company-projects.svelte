<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import ArrowUpRightIcon from '@lucide/svelte/icons/arrow-up-right'
  import ChartGanttIcon from '@lucide/svelte/icons/chart-gantt'
  import CircleIcon from '@lucide/svelte/icons/circle'
  import CircleAlertIcon from '@lucide/svelte/icons/circle-alert'
  import CircleCheckIcon from '@lucide/svelte/icons/circle-check'
  import CircleDashedIcon from '@lucide/svelte/icons/circle-dashed'
  import FlagIcon from '@lucide/svelte/icons/flag'
  import KanbanIcon from '@lucide/svelte/icons/kanban'
  import ListIcon from '@lucide/svelte/icons/list'
  import ListChecksIcon from '@lucide/svelte/icons/list-checks'
  import PlusIcon from '@lucide/svelte/icons/plus'
  import { flip } from 'svelte/animate'
  import { crossfade, slide } from 'svelte/transition'
  import { resolve } from '$app/paths'
  import PillTabs from '$lib/components/page/pill-tabs.svelte'
  import { Button } from '$lib/components/ui/button'
  import { NativeSelect } from '$lib/components/ui/native-select'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import { prefersReducedMotion } from '$lib/gestures/panel-slide'
  import {
    canMove,
    focusAfter,
    groupForList,
    KANBAN_COLUMNS,
    kanbanColumns,
    placeInColumn,
    priorityByProject,
    progressPct,
    timelineLayout,
    type BoardGroup,
    type BoardOrder,
    type BoardView,
    type KanbanColumn,
    type ProjectPriority,
  } from '$lib/memory/projects-board'
  import { m } from '$lib/paraglide/messages.js'
  import type { CompanyProject } from '$lib/server/memory/company-projects'
  import type { TeamRow } from '$lib/server/memory/team-overview'
  import { markOf } from '$lib/shell/module-tone'
  import TimelineCreateProjectDialog from '../../../../timeline/timeline-create-project-dialog.svelte'

  /**
   * Projects › Company projects (plan/phase-projects-gtd.md, "The page" §3): every project I may see
   * (memory.company_projects) as a board (the default: Someday / Active / Done), a GTD list or a
   * timeline. View and filter are URL state (?view=, ?who=).
   *
   * Look (owner 2026-12-20, the "agent inbox" reference video): each column / group is a soft grey
   * tray with an uppercase header and a count badge; a project is a white card — mark + title, the
   * owner · next action as its description, a footer with its state on the left and its numbers on
   * the right. A card opens in place (milestones, people, actions); the project page is one click
   * further. Board and List share the trays: the board lays them side by side, the list stacks them.
   *
   * Only my own projects change: focus order (memory.set_project_focus) and status
   * (memory.set_project_status); colleagues' are read-only. Stalled = needs you → the coral mark.
   * The board's column order is mine to arrange, every card included (memory.set_projects_board_order,
   * owner 2026-12-21): a card dropped within its column lands where it was dropped, for me only.
   */
  let {
    projects,
    boardOrder,
    view,
    who,
    viewerId,
    people,
    onview,
    onwho,
    onchanged,
  }: {
    projects: CompanyProject[]
    boardOrder: BoardOrder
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
  const COLUMN_ICON = { someday: CircleDashedIcon, active: CircleIcon, completed: CircleCheckIcon }
  const GROUP_ICON: Record<BoardGroup, typeof CircleIcon> = {
    stalled: CircleAlertIcon,
    active: CircleIcon,
    waiting: CircleIcon,
    someday: CircleDashedIcon,
    done: CircleCheckIcon,
  }
  const VIEWS: Array<{ id: BoardView; label: () => string; icon: typeof KanbanIcon }> = [
    { id: 'kanban', label: m.projects_view_kanban, icon: KanbanIcon },
    { id: 'list', label: m.projects_view_list, icon: ListIcon },
    { id: 'timeline', label: m.projects_view_timeline, icon: ChartGanttIcon },
  ]
  const PRIORITY_LABEL: Record<ProjectPriority, () => string> = {
    high: m.projects_priority_high,
    medium: m.projects_priority_medium,
    low: m.projects_priority_low,
  }
  const PRIORITY_BARS: Record<ProjectPriority, number> = { high: 3, medium: 2, low: 1 }
  const RING_R = 6
  const RING_C = 2 * Math.PI * RING_R

  /** A card that changes column flies there (reference video); none of it with reduced motion. */
  const motion = (ms: number) => (prefersReducedMotion() ? 0 : ms)
  const [send, receive] = crossfade({ duration: () => motion(260), fallback: (node) => slide(node, { duration: motion(180) }) })

  const pictureOf = $derived(new Map(people.map((p) => [p.id, p.picture])))
  const groups = $derived(groupForList(projects))
  /** The order just dropped, shown until the saved one comes back (then the server's again). */
  let arranging = $state<BoardOrder | null>(null)
  const order = $derived(arranging ?? boardOrder)
  const columns = $derived(kanbanColumns(projects, order))
  const timeline = $derived(timelineLayout(projects, new Date()))
  const priority = $derived(priorityByProject(projects))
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
  /** Where the dragged card would land: before this card, or at the column's end (null). */
  let dropBefore = $state<string | null>(null)
  /** The one card opened in place (reference: a card unfolds its detail and actions). */
  let openId = $state<string | null>(null)

  const markClass = (p: CompanyProject) =>
    p.gtdGroup === 'stalled'
      ? 'bg-[var(--tone-coral)]'
      : p.gtdGroup === 'someday' || p.gtdGroup === 'done'
        ? 'bg-muted-foreground/30'
        : `mark mark-${markOf('memory')}`

  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  const href = (p: CompanyProject) => resolve(`/m/memory/projects/${p.id}`)
  /** The deadline as a word when it is close (today / tomorrow), else the day; null without one. */
  function dueOf(p: CompanyProject): string | null {
    if (!p.deadline) return null
    const today = new Date()
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (p.deadline === key(today)) return m.projects_today()
    if (p.deadline === key(new Date(today.getTime() + 86_400_000))) return m.projects_tomorrow()
    return day(`${p.deadline}T12:00:00`)
  }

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

  /** A drop is allowed in the card's own column (arranging) and, for my own projects, any other (moving). */
  function canDropIn(col: KanbanColumn): boolean {
    const p = dragging ? projects.find((x) => x.id === dragging) : undefined
    return p !== undefined && (p.status === col || canMove(p, viewerId))
  }

  /** Over a card: land before it in its upper half, after it in its lower half. */
  function overCard(e: DragEvent, col: KanbanColumn, index: number) {
    if (!canDropIn(col)) return
    e.preventDefault()
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const lower = e.clientY > rect.top + rect.height / 2
    dropOn = col
    dropBefore = lower ? (columns[col][index + 1]?.id ?? null) : columns[col][index]!.id
  }

  async function saveOrder(col: KanbanColumn, ids: string[]) {
    arranging = { ...order, [col]: ids }
    const body = new FormData()
    body.set('column', col)
    for (const id of ids) body.append('project_entity_id', id)
    const res = await fetch('?/order', { method: 'POST', body, headers: { accept: 'application/json' } })
    const result = (await res.json()) as { type: string }
    if (!res.ok || result.type !== 'success') throw new Error(result.type)
  }

  async function drop(col: KanbanColumn) {
    const id = dragging
    const before = dropBefore
    dragging = null
    dropOn = null
    dropBefore = null
    const p = id ? projects.find((x) => x.id === id) : undefined
    if (!p) return
    const shown = columns[col].map((x) => x.id)
    const next = placeInColumn(shown, order[col] ?? [], p.id, before)
    if (p.status !== col) {
      await setStatus(p.id, col)
      if (projects.find((x) => x.id === p.id)?.status !== col) return
    } else if (next.slice(0, shown.length).join() === shown.join()) {
      return
    }
    busy = true
    failure = null
    try {
      await saveOrder(col, next)
      await onchanged()
    } catch {
      failure = m.projects_order_error()
    } finally {
      arranging = null
      busy = false
    }
  }

  function toggle(id: string) {
    openId = openId === id ? null : id
  }
</script>

{#snippet mark(p: CompanyProject)}
  <!-- In a 16px slot, as wide as the status icons under it and the tray's icon above it: one icon line, one text line. -->
  <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true"
    ><span class="size-2.5 rounded-[3px] {markClass(p)}"></span></span
  >
{/snippet}

{#snippet countBadge(n: number)}
  <span class="rounded-md bg-foreground/[0.06] px-1.5 py-px text-xs font-medium text-muted-foreground tabular-nums"
    >{n}</span
  >
{/snippet}

{#snippet ring(pct: number)}
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" class="shrink-0">
    <circle cx="8" cy="8" r={RING_R} fill="none" stroke="currentColor" stroke-opacity="0.18" stroke-width="2.2" />
    <circle
      cx="8"
      cy="8"
      r={RING_R}
      fill="none"
      stroke="var(--tone-blue)"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-dasharray="{Math.max((RING_C * pct) / 100, 0.01)} {RING_C}"
      transform="rotate(-90 8 8)"
    />
  </svg>
{/snippet}

<!-- The footer's left side: where the project stands, in the reference's "status · time" slot. -->
{#snippet standing(p: CompanyProject, wide: boolean)}
  {@const pct = progressPct(p.tasks)}
  <span class="flex min-w-0 items-center gap-2.5" data-testid="kanban-card-state">
    {#if p.gtdGroup === 'done'}
      <span class="flex size-4 shrink-0 items-center justify-center" aria-hidden="true"
        ><span class="size-2 rounded-full bg-[var(--tone-green)]"></span></span
      >
      <span class="truncate">{p.completedAt ? m.projects_done_on({ date: day(p.completedAt) }) : m.projects_column_done()}</span>
    {:else if p.gtdGroup === 'stalled'}
      <CircleAlertIcon class="size-4 shrink-0 text-[var(--tone-coral)]" aria-hidden="true" />
      <span class="truncate">{m.projects_group_stalled()}</span>
    {:else if p.gtdGroup === 'someday'}
      <CircleDashedIcon class="size-4 shrink-0" aria-hidden="true" />
      <span class="truncate">{m.projects_group_someday()}</span>
    {:else}
      {@render ring(pct)}
      <span class="truncate" aria-label={m.projects_progress({ pct })}>
        {#if wide}{p.gtdGroup === 'waiting' ? m.projects_group_waiting() : m.projects_group_active()} · {/if}{pct}%
      </span>
    {/if}
  </span>
{/snippet}

<!-- The footer's right side: the project's numbers, split by hairlines like the reference's counters. -->
{#snippet numbers(p: CompanyProject)}
  {@const prio = priority.get(p.id)}
  {@const due = p.gtdGroup === 'done' ? null : dueOf(p)}
  <span class="ml-auto flex shrink-0 items-center gap-2.5 tabular-nums">
    {#if prio}
      <span
        class="flex items-center"
        title="{PRIORITY_LABEL[prio]()} · {m.projects_priority_hint()}"
        data-testid="kanban-card-priority"
        data-priority={prio}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          {#each [0, 1, 2] as i (i)}
            <rect
              x={1 + i * 4}
              y={8 - i * 3}
              width="2.4"
              height={3 + i * 3}
              rx="1"
              fill="currentColor"
              opacity={i < PRIORITY_BARS[prio] ? 1 : 0.25}
            />
          {/each}
        </svg>
        <span class="sr-only">{PRIORITY_LABEL[prio]()}</span>
      </span>
    {/if}
    {#if due}
      <span class="h-3.5 w-px bg-border" aria-hidden="true"></span>
      <span class="flex items-center gap-1.5" data-testid="kanban-card-when">
        <FlagIcon class="size-3" aria-hidden="true" />{due}
      </span>
    {/if}
    <span class="h-3.5 w-px bg-border" aria-hidden="true"></span>
    <span
      class="flex items-center gap-1.5"
      data-testid="kanban-card-tasks"
      title={m.projects_task_count({ done: p.tasks.done, total: p.tasks.total })}
    >
      <ListChecksIcon class="size-3" aria-hidden="true" />{p.tasks.done}/{p.tasks.total}
    </span>
  </span>
{/snippet}

<!-- The opened card: milestones as a small timeline, who works in it, then the actions. -->
{#snippet detail(p: CompanyProject)}
  {@const movable = canMove(p, viewerId)}
  {@const mine = ownActive.includes(p.id)}
  <div class="mt-3 flex flex-col gap-3 border-t border-border pt-3" transition:slide={{ duration: motion(180) }}>
    <p class="text-xs text-muted-foreground">{m.projects_owned_by({ name: p.owner.name })}</p>
    {#if p.milestones.length > 0}
      <ol class="flex flex-col" aria-label={m.projects_milestones()}>
        {#each p.milestones as ms, i (i)}
          <li class="relative flex items-start gap-3 pb-2.5 pl-4 last:pb-0">
            {#if i < p.milestones.length - 1}
              <span class="absolute top-2.5 bottom-0 left-[3px] w-px bg-border" aria-hidden="true"></span>
            {/if}
            <span
              class="absolute top-[7px] left-0 size-[7px] rounded-full {ms.done ? 'bg-foreground' : 'bg-muted-foreground/40'}"
              aria-hidden="true"
            ></span>
            <span class="min-w-0 flex-1 text-sm {ms.done ? 'text-muted-foreground line-through' : 'text-foreground'}"
              >{ms.label}</span
            >
            {#if ms.date}
              <span class="shrink-0 text-xs text-muted-foreground tabular-nums">{day(`${ms.date}T12:00:00`)}</span>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
    {#if p.people.length > 0}
      <div class="flex items-center gap-2 text-xs text-muted-foreground">
        <span class="flex shrink-0 -space-x-1.5" aria-label={m.projects_people()}>
          {#each p.people.slice(0, 6) as person (person.id)}
            <UserAvatar
              name={person.name}
              image={pictureOf.get(person.id) ?? null}
              size="sm"
              round
              class="ring-2 ring-card"
              testid="project-person"
            />
          {/each}
        </span>
        <span class="truncate">{p.people.map((x) => x.name).join(', ')}</span>
      </div>
    {/if}
    <div class="flex flex-wrap items-center justify-end gap-2">
      {#if mine}
        <span class="mr-auto flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.graph_timeline_project_focus_up({ label: p.label })}
            disabled={busy || ownActive[0] === p.id}
            onclick={() => void moveFocus(p.id, -1)}><ArrowUp /></Button
          >
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.graph_timeline_project_focus_down({ label: p.label })}
            disabled={busy || ownActive.at(-1) === p.id}
            onclick={() => void moveFocus(p.id, 1)}><ArrowDown /></Button
          >
        </span>
      {/if}
      {#if movable}
        <span class="contents" role="group" aria-label={m.projects_move_to({ label: p.label })}>
          {#each KANBAN_COLUMNS.filter((c) => c !== p.status) as c (c)}
            <Button variant="outline" disabled={busy} onclick={() => void setStatus(p.id, c)}
              >{COLUMN_LABEL[c]()}</Button
            >
          {/each}
        </span>
      {/if}
      <Button href={href(p)}>{m.projects_open()}<ArrowUpRightIcon data-icon="inline-end" /></Button>
    </div>
  </div>
{/snippet}

{#snippet card(p: CompanyProject, wide: boolean)}
  {@const movable = canMove(p, viewerId)}
  {@const open = openId === p.id}
  <div
    class="rounded-xl border bg-card p-4 text-left shadow-[0_1px_2px_rgb(0_0_0/0.05)] transition-[box-shadow,opacity] hover:shadow-[0_2px_8px_rgb(0_0_0/0.07)] {p.gtdGroup ===
    'stalled'
      ? 'border-[var(--tone-coral)]/45'
      : 'border-border/70'} {!wide ? 'cursor-grab active:cursor-grabbing' : ''} {dragging === p.id
      ? 'opacity-40'
      : ''}"
    role="group"
    aria-label={p.label}
    draggable={!wide && !busy && !open}
    ondragstart={(e) => {
      dragging = p.id
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer?.setData('text/plain', p.id)
    }}
    ondragend={() => {
      dragging = null
      dropOn = null
      dropBefore = null
    }}
    data-testid={wide ? 'project-row' : 'kanban-card'}
    data-group={p.gtdGroup}
    data-movable={movable}
  >
    <button
      type="button"
      class="block w-full cursor-[inherit] text-left outline-none focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring"
      aria-expanded={open}
      onclick={() => toggle(p.id)}
    >
      <span class="flex min-w-0 items-center gap-2.5">
        {@render mark(p)}
        <span class="min-w-0 truncate type-section text-foreground">{p.label}</span>
        {#if p.roadmap}
          <span class="shrink-0 rounded-md bg-muted px-1.5 py-px text-xs text-muted-foreground"
            >{m.projects_roadmap_badge()}</span
          >
        {/if}
      </span>
      <span
        class="mt-1.5 block pl-6.5 text-sm leading-relaxed text-muted-foreground {wide ? 'truncate' : 'line-clamp-2'}"
      >
        {p.owner.name} · {p.nextAction ? p.nextAction.title : m.projects_no_next()}
      </span>
      <span class="mt-3 flex items-center gap-3 text-sm whitespace-nowrap text-muted-foreground">
        {@render standing(p, wide)}
        {@render numbers(p)}
      </span>
    </button>
    {#if open}{@render detail(p)}{/if}
  </div>
{/snippet}

<section aria-labelledby="company-projects-title" data-testid="company-projects">
  <!-- Phones: the heading with Add project at the row's end, then the two switches, each the full width of the cards
       under them (an iPad: side by side); from lg everything is one row, Add project last. -->
  <div class="mb-3 flex flex-wrap items-center gap-2">
    <div class="flex w-full items-center gap-2 lg:contents">
      <Heading level={2} id="company-projects-title" class="mr-auto text-foreground">
        {m.projects_company_title()}
      </Heading>
      <Button class="lg:order-last" onclick={() => (createOpen = true)} data-testid="projects-create">
        <PlusIcon data-icon="inline-start" />{m.graph_timeline_create_project()}
      </Button>
    </div>
    <PillTabs
      fill
      class="sm:w-fit"
      role="group"
      label={m.projects_filter_label()}
      current={who}
      tabs={[
        { id: null, label: m.projects_filter_everyone() },
        { id: viewerId, label: m.projects_filter_me() },
      ]}
      onselect={(id) => onwho(id)}
    >
      {#snippet trailing()}
        <!-- A segment of the switch: the chosen one's white pill when a person is picked. -->
        <NativeSelect
          size="xs"
          containerClass="max-w-36 flex-1"
          class="rounded-full border-0 {personValue
            ? 'surface-rim bg-card font-medium dark:bg-card'
            : 'text-muted-foreground dark:bg-transparent'}"
          aria-label={m.projects_filter_person()}
          value={personValue}
          onchange={(e) => onwho(e.currentTarget.value || null)}
        >
          <option value="">{m.projects_filter_person()}</option>
          {#each people.filter((p) => p.id !== viewerId) as p (p.id)}
            <option value={p.id}>{p.name}</option>
          {/each}
        </NativeSelect>
      {/snippet}
    </PillTabs>
    <!-- Board / List (/ Timeline): the one sliding segmented control, icon + word. -->
    <PillTabs
      fill
      class="sm:w-fit"
      role="group"
      label={m.projects_view_label()}
      current={view}
      tabs={VIEWS.map((v) => ({ id: v.id, label: v.label(), icon: v.icon }))}
      tabTestId={(id) => `projects-view-${id}`}
      onselect={(id) => onview(id)}
    />
  </div>

  {#if failure}
    <p class="mb-2 text-xs text-destructive" role="alert">{failure}</p>
  {/if}

  {#if projects.length === 0}
    <p class="rounded-2xl bg-muted/60 px-4 py-10 text-center text-sm text-muted-foreground">
      {m.projects_empty()}
    </p>
  {:else if view === 'list'}
    <div class="flex flex-col gap-3" data-testid="projects-list">
      {#each groups as g (g.group)}
        {@const GroupIcon = GROUP_ICON[g.group]}
        <div class="rounded-2xl bg-muted/60 p-1.5" role="list" aria-label={GROUP_LABEL[g.group]()}>
          <Heading level={3}
            class="gap-2.5 px-[17px] pt-2 pb-2.5 tracking-[0.12em] text-muted-foreground uppercase"
          >
            <GroupIcon
              class="size-4 {g.group === 'stalled' ? 'text-[var(--tone-coral)]' : ''}"
              aria-hidden="true"
            />
            {GROUP_LABEL[g.group]()}
            {@render countBadge(g.projects.length)}
          </Heading>
          <div class="flex flex-col gap-1.5">
            {#each g.projects as p (p.id)}
              <div role="listitem" animate:flip={{ duration: motion(220) }}>{@render card(p, true)}</div>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {:else if view === 'kanban'}
    <div class="@container" data-testid="projects-kanban">
      <div class="grid grid-cols-1 items-start gap-3 @2xl:grid-cols-3">
        {#each KANBAN_COLUMNS as col (col)}
          {@const ColumnIcon = COLUMN_ICON[col]}
          <div
            class="flex flex-col gap-1.5 rounded-2xl bg-muted/60 p-1.5 transition-shadow {dropOn === col
              ? 'shadow-[inset_0_0_0_2px_var(--ring)]'
              : ''}"
            role="list"
            aria-label={COLUMN_LABEL[col]()}
            data-testid="projects-column-{col}"
            ondragover={(e) => {
              if (canDropIn(col)) {
                e.preventDefault()
                // Over the tray itself (its header, the space below the cards): the column's end.
                dropOn = col
                dropBefore = null
              }
            }}
            ondragleave={(e) => {
              if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
                dropOn = dropOn === col ? null : dropOn
              }
            }}
            ondrop={(e) => {
              e.preventDefault()
              void drop(col)
            }}
          >
            <Heading level={3}
              class="gap-2.5 px-[17px] pt-1.5 pb-1 tracking-[0.12em] text-muted-foreground uppercase"
            >
              <ColumnIcon class="size-4 shrink-0" aria-hidden="true" />
              <span class="min-w-0 flex-1 truncate @2xl:text-center">{COLUMN_LABEL[col]()}</span>
              <span class="shrink-0">{@render countBadge(columns[col].length)}</span>
            </Heading>
            {#each columns[col] as p, index (p.id)}
              <div
                role="listitem"
                class="relative"
                animate:flip={{ duration: motion(220) }}
                in:receive={{ key: p.id }}
                out:send={{ key: p.id }}
                ondragover={(e) => overCard(e, col, index)}
                ondrop={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  void drop(col)
                }}
              >
                <!-- Where the card lands: a line in the gap above (or below the last), floating — no layout shift. -->
                {#if dragging && dragging !== p.id && dropOn === col && (dropBefore === p.id || (dropBefore === null && index === columns[col].length - 1))}
                  <span
                    class="pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-ring {dropBefore === p.id
                      ? '-top-1'
                      : '-bottom-1'}"
                    aria-hidden="true"
                    data-testid="kanban-drop-line"
                  ></span>
                {/if}
                {@render card(p, false)}
              </div>
            {:else}
              <p class="pt-1 pr-[17px] pb-3 pl-[43px] text-sm @2xl:px-3 @2xl:pt-4 @2xl:pb-6 @2xl:text-center text-muted-foreground">{m.projects_column_empty()}</p>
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
        <Heading level={3} class="mt-4 mb-1.5 px-1 text-muted-foreground">{m.projects_timeline_undated()}</Heading>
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
