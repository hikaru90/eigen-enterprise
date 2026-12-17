<script lang="ts">
  import type { TemporalEventListItem } from '../api/temporal-events/+server'
  import type { CreateProjectResponse } from '../api/timeline/projects/+server'
  import type { SetProjectFocusRequest } from '../api/timeline/projects/[entityId]/focus/+server'
  import type { AssignProjectResponse } from '../api/timeline/projects/assign/+server'
  import type { TimelineProjectCard } from './timeline-data-derive'
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import PlusIcon from '@lucide/svelte/icons/plus'
  import { resolve } from '$app/paths'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import type { ProjectListItem } from '$lib/server/memory/project-list'
  import {
    findTemporalListItemByRef,
    isTemporalEventCompleted,
    filterOpenTimelineItemsForProject,
  } from './temporal-events-utils'
  import TimelineCreateProjectDialog from './timeline-create-project-dialog.svelte'
  import TimelineProjectAssignDialog from './timeline-project-assign-dialog.svelte'
  import TimelineUnassignedTasks from './timeline-unassigned-tasks.svelte'

  type Props = {
    projectCards: TimelineProjectCard[]
    unassignedItems: TemporalEventListItem[]
    /** Open items — used for next-action / detail task lists. */
    items: TemporalEventListItem[]
    onGoToTask: (itemId: string) => void
    onQuickAction: (eventId: string, action: 'mark_done' | 'reopen') => void | Promise<void>
    onRefresh?: () => void
    updatingEventId?: string | null
  }

  let {
    projectCards,
    unassignedItems,
    items,
    onGoToTask,
    onQuickAction,
    onRefresh,
    updatingEventId = null,
  }: Props = $props()

  let createDialogOpen = $state(false)
  let assignProjectOpen = $state(false)
  let assignProjectItem = $state<TemporalEventListItem | null>(null)

  const unassignedTasks = $derived(
    [...unassignedItems].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    ),
  )

  // My focus order (memory.set_project_focus): only my own active projects move.
  const focusIds = $derived(projectCards.filter((c) => c.status === 'active' && c.catalog).map((c) => c.entityId))
  let focusBusy = $state(false)
  let focusError = $state<string | null>(null)

  async function moveFocus(entityId: string, step: -1 | 1) {
    const at = focusIds.indexOf(entityId)
    const target = at + step
    if (at < 0 || target < 0 || target >= focusIds.length) return
    const ordered = focusIds.filter((id) => id !== entityId)
    const body: SetProjectFocusRequest = { afterProjectEntityId: target === 0 ? null : ordered[target - 1] }
    focusBusy = true
    focusError = null
    try {
      const res = await fetch(`/api/timeline/projects/${encodeURIComponent(entityId)}/focus`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await res.text())
      onRefresh?.()
    } catch {
      focusError = m.graph_timeline_project_focus_error()
    } finally {
      focusBusy = false
    }
  }

  function formatShortDate(iso: string): string {
    return new Date(iso).toLocaleDateString()
  }

  function getNextAction(project: ProjectListItem | null): {
    summary: string
    itemId: string
  } | null {
    if (!project) return null
    if (project.nextAction) {
      const nextItem = findTemporalListItemByRef(items, project.nextAction.itemId)
      if (!nextItem || !isTemporalEventCompleted(nextItem)) return project.nextAction
    }
    const projectTasks = filterOpenTimelineItemsForProject(items, project.entityId)
    const withDue = projectTasks
      .filter((t) => t.startAt)
      .sort((a, b) => new Date(a.startAt!).getTime() - new Date(b.startAt!).getTime())
    if (withDue.length > 0) return { summary: withDue[0].semanticSummary, itemId: withDue[0].id }
    if (projectTasks.length > 0) {
      const sorted = [...projectTasks].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      )
      return { summary: sorted[0].semanticSummary, itemId: sorted[0].id }
    }
    return null
  }

  function statusLabel(status: ProjectListItem['status']): string {
    if (status === 'someday') return m.graph_timeline_project_status_someday()
    if (status === 'completed') return m.graph_timeline_project_status_completed()
    if (status === 'dismissed') return m.memory_timeline_project_dismissed()
    return m.graph_timeline_project_status_active()
  }

  function onProjectAssigned(_payload: AssignProjectResponse & { thoughtId: string }) {
    assignProjectOpen = false
    assignProjectItem = null
    onRefresh?.()
  }

  function onProjectCreated(_project: CreateProjectResponse) {
    onRefresh?.()
  }

  const filledPillClass =
    'h-auto shrink-0 rounded-md px-3 py-1 text-xs font-medium'
  const projectCardClass =
    'mb-2 flex w-full flex-col gap-y-1 rounded-lg border border-border bg-card py-3.5 px-4 text-left transition-colors hover:bg-muted/50'
</script>

<div class="flex min-h-0 flex-1 flex-col overflow-hidden px-3">
  <div class="relative z-10 shrink-0 bg-background pb-2">
    <div class="flex flex-wrap items-center justify-between gap-2 pb-2">
      <h2 class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {m.graph_timeline_projects_aria()}
      </h2>
      <Button
        type="button"
        class="{filledPillClass} gap-1 py-1.5"
        onclick={() => (createDialogOpen = true)}
      >
        <PlusIcon class="size-3.5" aria-hidden="true" />
        {m.graph_timeline_create_project()}
      </Button>
    </div>
  </div>

  <div class="relative min-h-0 flex-1" role="listbox" aria-label={m.graph_timeline_projects_aria()}>
    <div
      class="absolute inset-0 z-0 overflow-y-auto pb-28 pr-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
    >
      {#if projectCards.length === 0 && unassignedTasks.length === 0}
        <p class="text-muted-foreground px-1 py-8 text-center text-sm">
          {m.graph_timeline_projects_empty()}
        </p>
      {:else}
        {#if focusError}
          <p class="px-1 pb-2 text-xs text-destructive" role="alert">{focusError}</p>
        {/if}
        <div class="flex flex-col gap-2">
          {#each projectCards as project (project.entityId)}
            {@const catalogProject = project.catalog}
            {@const projectNextAction = getNextAction(catalogProject)}
            {@const openLoopCount = project.group.items.length}
            {@const focusAt = focusIds.indexOf(project.entityId)}
            <div class="flex min-w-0 items-start gap-1">
            <a
              href={resolve(`/m/memory/projects/${project.entityId}`)}
              class="{projectCardClass} min-w-0 flex-1 {project.status === 'someday' ? 'opacity-50' : ''}"
              data-testid="project-card"
            >
              <div class="flex w-full min-w-0 items-start justify-between gap-2">
                <p class="truncate text-sm leading-[1.2] text-foreground">{project.label}</p>
                {#if openLoopCount > 0}
                  <span class="shrink-0 text-xs leading-[1.2] text-muted-foreground">
                    {m.graph_timeline_project_open_loops({ count: openLoopCount })}
                  </span>
                {/if}
              </div>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span class="text-xs leading-[1.2] text-foreground"
                  >{statusLabel(project.status)}</span
                >
              </div>
              {#if projectNextAction}
                <div class="flex items-start gap-x-[11px]">
                  <span class="shrink-0 text-xs leading-[1.2] text-foreground">{m.memory_timeline_next()}</span>
                  <span class="line-clamp-2 text-xs leading-[1.2] text-muted-foreground">
                    {projectNextAction.summary}
                  </span>
                </div>
              {/if}
              {#if catalogProject?.targetDate}
                <p class="text-xs leading-[1.2] text-muted-foreground">
                  {m.graph_timeline_project_deadline({
                    date: formatShortDate(catalogProject.targetDate),
                  })}
                </p>
              {/if}
              {#if (catalogProject?.tasks.length ?? 0) > 0}
                {@const visibleTasks = catalogProject?.tasks.slice(0, 4) ?? []}
                {@const hiddenTaskCount = (catalogProject?.tasks.length ?? 0) - visibleTasks.length}
                <div class="flex flex-col gap-0.5" data-testid="project-waterfall">
                  <span class="text-xs leading-[1.2] text-muted-foreground"
                    >{m.graph_timeline_project_waterfall()}</span
                  >
                  <ol class="flex flex-col gap-0.5">
                    {#each visibleTasks as task (task.itemId)}
                      <li class="text-xs leading-[1.2] text-muted-foreground">
                        {task.rank}. {task.summary}
                      </li>
                    {/each}
                  </ol>
                  {#if hiddenTaskCount > 0}
                    <span class="text-xs leading-[1.2] text-muted-foreground"
                      >{m.timeline_more_tasks({ count: hiddenTaskCount })}</span
                    >
                  {/if}
                </div>
              {/if}
              {#if (catalogProject?.milestones.length ?? 0) > 0}
                <div class="flex flex-col gap-0.5" data-testid="project-milestones">
                  <span class="text-xs leading-[1.2] text-muted-foreground"
                    >{m.graph_timeline_project_milestones()}</span
                  >
                  <div class="flex flex-wrap gap-1">
                    {#each catalogProject?.milestones ?? [] as milestone (milestone.id)}
                      <span
                        class="rounded border border-border px-1.5 py-0.5 text-xs leading-[1.2] text-muted-foreground"
                      >
                        {milestone.label}{#if milestone.targetDate}
                          · {formatShortDate(milestone.targetDate)}{/if}
                      </span>
                    {/each}
                  </div>
                </div>
              {/if}
            </a>
            {#if focusAt >= 0 && focusIds.length > 1}
              <div class="flex shrink-0 flex-col gap-0.5 pt-2" data-testid="project-focus">
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  class="size-7"
                  disabled={focusBusy || focusAt === 0}
                  onclick={() => moveFocus(project.entityId, -1)}
                  aria-label={m.graph_timeline_project_focus_up({ label: project.label })}
                  ><ArrowUp class="size-3.5" aria-hidden="true" /></Button
                >
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  class="size-7"
                  disabled={focusBusy || focusAt === focusIds.length - 1}
                  onclick={() => moveFocus(project.entityId, 1)}
                  aria-label={m.graph_timeline_project_focus_down({ label: project.label })}
                  ><ArrowDown class="size-3.5" aria-hidden="true" /></Button
                >
              </div>
            {/if}
            </div>
          {/each}

          {#if unassignedTasks.length > 0}
            <TimelineUnassignedTasks
              tasks={unassignedTasks}
              {updatingEventId}
              {onQuickAction}
              {onGoToTask}
              onAssign={(task) => {
                assignProjectItem = task
                assignProjectOpen = true
              }}
            />
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <TimelineCreateProjectDialog
    bind:open={createDialogOpen}
    onClose={() => (createDialogOpen = false)}
    onCreated={onProjectCreated}
  />

  {#if assignProjectOpen}
    <TimelineProjectAssignDialog
      open={true}
      item={assignProjectItem}
      onClose={() => {
        assignProjectOpen = false
        assignProjectItem = null
      }}
      onAssigned={onProjectAssigned}
    />
  {/if}
</div>
