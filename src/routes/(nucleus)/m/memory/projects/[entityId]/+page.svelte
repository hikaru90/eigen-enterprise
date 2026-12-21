<script lang="ts">
  import type { TemporalEventListItem } from '../../../../../api/temporal-events/+server'
  import type { PageData } from './$types'
  import ArrowLeftIcon from '@lucide/svelte/icons/arrow-left'
  import CircleCheckIcon from '@lucide/svelte/icons/circle-check'
  import FileTextIcon from '@lucide/svelte/icons/file-text'
  import FolderKanbanIcon from '@lucide/svelte/icons/folder-kanban'
  import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle'
  import PencilLine from '@lucide/svelte/icons/pencil-line'
  import SparklesIcon from '@lucide/svelte/icons/sparkles'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { deserialize } from '$app/forms'
  import { afterNavigate, goto, invalidate } from '$app/navigation'
  import { resolve } from '$app/paths'
  import { page } from '$app/state'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import MemoryOwnerLabel from '$lib/components/memory-owner-label.svelte'
  import MemoryPrivateSwitch from '$lib/components/memory-private-switch.svelte'
  import * as AlertDialog from '$lib/components/ui/alert-dialog'
  import { Button } from '$lib/components/ui/button'
  import type { ShownError } from '$lib/errors/agent-report'
  import type { ReviewProjectResponse } from '$lib/memory/project-review-types'
  import type { ProjectTaskStatusFilter } from '$lib/memory/project-task-status-filter'
  import type { ProjectViewMode } from '$lib/memory/project-view-mode'
  import { canCompleteProject, completeIsProminent } from '$lib/memory/project-complete'
  import { requestErrorOf, shownOf } from '$lib/memory/request-error'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import { rememberedParams } from '$lib/stores/remembered-view'
  import ProjectGanttView from '../../../../../timeline/project-gantt-view.svelte'
  import ProjectKanbanView from '../../../../../timeline/project-kanban-view.svelte'
  import ProjectListView from '../../../../../timeline/project-list-view.svelte'
  import TemporalEventDetail from '../../../../../timeline/temporal-event-detail.svelte'
  import { filterItemsByStatus } from '../../../../../timeline/temporal-events-utils'
  import TimelineEditProjectDialog from '../../../../../timeline/timeline-edit-project-dialog.svelte'
  import { postTimelineQuickAction } from '../../../../../timeline/timeline-item-actions'
  import ProjectReviewDialog from './project-review-dialog.svelte'

  let { data }: { data: PageData } = $props()

  const project = $derived(data.project)
  /** A colleague's shared project: read-only (plan/shared-memory-voice-agent-tools.md §1). */
  const readOnly = $derived(!data.editable)
  // Kanban moves tasks between stages: a read-only project shows its list instead.
  const viewMode = $derived(readOnly && data.view === 'kanban' ? 'list' : data.view)
  const statusFilter = $derived(data.statusFilter)

  const statusFilterOptions: Array<{ value: ProjectTaskStatusFilter; label: string }> = [
    { value: 'open', label: m.graph_timeline_project_filter_open() },
    { value: 'all', label: m.graph_timeline_project_filter_all() },
  ]

  let optimisticItems = $state<TemporalEventListItem[] | null>(null)
  const items = $derived(optimisticItems ?? data.items)

  let selectedItem = $state<TemporalEventListItem | null>(null)
  let updatingEventId = $state<string | null>(null)
  let actionBusy = $state(false)
  let lastActionSummary = $state<string | null>(null)
  let editOpen = $state(false)
  let dismissOpen = $state(false)
  let completing = $state(false)
  let completedNow = $state(false)
  let completeError = $state<string | null>(null)
  let reviewing = $state(false)
  let reviewError = $state<ShownError | null>(null)
  let reviewOpen = $state(false)
  let reviewPayload = $state<ReviewProjectResponse | null>(null)
  let projectLabelOverride = $state<string | null>(null)
  let privateOverride = $state<boolean | null>(null)
  let visibilityBusy = $state(false)
  let visibilityError = $state<ShownError | null>(null)
  const isPrivate = $derived(privateOverride ?? project.visibility === 'private')

  const displayLabel = $derived(projectLabelOverride ?? project.label)

  const orderedItems = $derived.by(() => {
    const rankByThought = new Map(project.tasks.map((task) => [task.thoughtId, task.rank]))
    return [...items].sort((a, b) => {
      const ra = rankByThought.get(a.thoughtId) ?? Number.MAX_SAFE_INTEGER
      const rb = rankByThought.get(b.thoughtId) ?? Number.MAX_SAFE_INTEGER
      if (ra !== rb) return ra - rb
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    })
  })

  const visibleItems = $derived(filterItemsByStatus(orderedItems, statusFilter))

  function statusLabel(status: typeof project.status): string {
    if (status === 'someday') return m.graph_timeline_project_status_someday()
    if (status === 'completed') return m.graph_timeline_project_status_completed()
    return m.graph_timeline_project_status_active()
  }

  async function reloadProject() {
    optimisticItems = null
    projectLabelOverride = null
    await invalidate(`project:${project.entityId}`)
    await invalidate('timeline:temporal-events')
  }

  /**
   * The view (list · timeline · board) and the open/all filter come back on every project I open
   * (owner 2026-12-21). afterNavigate, not onMount: moving between projects keeps this page mounted.
   */
  const remembered = rememberedParams('memory-project', ['view', 'status'])
  afterNavigate(() => {
    const search = remembered.restore(page.url)
    if (search) {
      void goto(resolve(`/m/memory/projects/${project.entityId}${search}`), {
        replaceState: true,
        noScroll: true,
        keepFocus: true,
      })
    }
  })

  async function setViewMode(next: ProjectViewMode) {
    await gotoWithParam('view', next)
  }

  async function setStatusFilter(next: ProjectTaskStatusFilter) {
    selectedItem = null
    await gotoWithParam('status', next)
  }

  async function gotoWithParam(key: 'view' | 'status', value: string) {
    const url = new URL(page.url)
    url.searchParams.set(key, value)
    remembered.save(url.searchParams)
    const search = url.search ? `?${url.searchParams.toString()}` : ''
    await goto(resolve(`/m/memory/projects/${project.entityId}${search}`), {
      replaceState: true,
      noScroll: true,
      keepFocus: true,
    })
  }

  async function onQuickAction(eventId: string, action: 'mark_done' | 'reopen' | 'archive') {
    updatingEventId = eventId
    actionBusy = true
    try {
      const result = await postTimelineQuickAction(eventId, action)
      lastActionSummary = result.summary
      optimisticItems = items.map((item) => (item.id === eventId ? result.item : item))
      if (selectedItem?.id === eventId) selectedItem = result.item
      await reloadProject()
    } catch (err) {
      console.error('project quick action failed', err)
    } finally {
      updatingEventId = null
      actionBusy = false
    }
  }

  async function onInstruction(eventId: string, instruction: string) {
    updatingEventId = eventId
    actionBusy = true
    try {
      const res = await fetch(`/api/temporal-events/${encodeURIComponent(eventId)}/action`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'instruction', instruction }),
      })
      if (!res.ok) throw new Error(await res.text())
      const body = (await res.json()) as { item: TemporalEventListItem; summary?: string }
      optimisticItems = items.map((item) => (item.id === eventId ? body.item : item))
      if (selectedItem?.id === eventId) selectedItem = body.item
      lastActionSummary = body.summary ?? null
      await reloadProject()
    } catch (err) {
      console.error('project instruction failed', err)
    } finally {
      updatingEventId = null
      actionBusy = false
    }
  }

  /** The row's trash (confirmed in the detail): deletes the thought behind it for good. */
  async function onDeleteTask(eventId: string) {
    updatingEventId = eventId
    actionBusy = true
    try {
      const res = await fetch(`/api/temporal-events/${encodeURIComponent(eventId)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error((await res.text()) || m.memory_project_request_failed({ status: res.status }))
      const body = (await res.json()) as { summary: string }
      optimisticItems = items.filter((item) => item.id !== eventId)
      selectedItem = null
      lastActionSummary = body.summary
      await reloadProject()
    } catch (err) {
      lastActionSummary = err instanceof Error ? err.message : String(err)
    } finally {
      updatingEventId = null
      actionBusy = false
    }
  }

  async function openReview() {
    if (reviewing) return
    reviewing = true
    reviewError = null
    try {
      const res = await fetch(`/api/timeline/projects/${project.entityId}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      })
      if (!res.ok) throw await requestErrorOf(res)
      reviewPayload = (await res.json()) as ReviewProjectResponse
      reviewOpen = true
    } catch (err) {
      reviewError = shownOf(err)
    } finally {
      reviewing = false
    }
  }

  /** The Private switch: saved at once (memory.set_project_visibility), tasks follow the project. */
  async function changeVisibility(next: boolean) {
    visibilityBusy = true
    visibilityError = null
    try {
      const res = await fetch(`/api/timeline/projects/${project.entityId}/visibility`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ private: next }),
      })
      if (!res.ok) throw await requestErrorOf(res)
      const body = (await res.json()) as { visibility: 'private' | 'company' }
      privateOverride = body.visibility === 'private'
    } catch (err) {
      const shown = shownOf(err)
      visibilityError = { error: `${m.memory_private_failed()} ${shown.error}`, agent: shown.agent }
    } finally {
      visibilityBusy = false
    }
  }

  async function confirmDismiss() {
    dismissOpen = false
    const res = await fetch(`/api/timeline/projects/${project.entityId}/dismiss`, {
      method: 'POST',
    })
    if (!res.ok) {
      console.error('Failed to dismiss project', await res.text())
      return
    }
    await goto(resolve('/m/memory/projects'))
  }

  const completable = $derived({
    status: project.status,
    openTaskCount: project.openTaskCount,
    taskCount: project.tasks.length,
  })

  /** Complete project (wish d1882bb6): memory.set_project_status via the Projects board's status action. */
  async function completeProject() {
    completing = true
    completeError = null
    try {
      const form = new FormData()
      form.set('project_entity_id', project.entityId)
      form.set('status', 'completed')
      const res = await fetch('/m/memory/projects?/status', {
        method: 'POST',
        headers: { 'x-sveltekit-action': 'true' },
        body: form,
      })
      const result = deserialize(await res.text())
      if (result.type !== 'success') {
        const reason =
          result.type === 'failure'
            ? String((result.data as { error?: string } | undefined)?.error ?? res.status)
            : result.type === 'error'
              ? String((result.error as { message?: string } | undefined)?.message ?? res.status)
              : String(res.status)
        completeError = m.memory_project_complete_failed({ reason })
        return
      }
      completedNow = true
      await invalidate(`project:${project.entityId}`)
    } catch (err) {
      completeError = m.memory_project_complete_failed({
        reason: err instanceof Error ? err.message : String(err),
      })
    } finally {
      completing = false
    }
  }

  /** On a ghost xs Button: the chosen tab is the lit pill, the others sit flat on the track. */
  const viewPillClass = (active: boolean) =>
    active
      ? 'surface-light font-medium'
      : 'font-normal text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent'
</script>

<svelte:head><title>{docTitle(m.memory_task_project(), m.projects_title())}</title></svelte:head>

<div
  class="flex min-h-[70dvh] w-full flex-1 flex-col overflow-hidden px-4 pt-6 sm:px-6"
  data-testid="project-detail-page"
>
  <header class="border-border shrink-0 space-y-3 border-b pb-3">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0 flex-1">
        <a
          href={resolve('/m/memory/projects')}
          class="text-muted-foreground mb-2 inline-flex items-center gap-1 text-xs hover:text-foreground"
        >
          <ArrowLeftIcon class="size-3.5" aria-hidden="true" />
          {m.graph_timeline_project_back()}
        </a>
        <h2 class="flex items-center gap-2 text-base font-semibold">
          <FolderKanbanIcon class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
          <span class="truncate">{displayLabel}</span>
        </h2>
        {#if readOnly}
          <div class="mt-1"><MemoryOwnerLabel name={data.owner.name} /></div>
        {/if}
        <p class="text-muted-foreground text-xs">
          {statusLabel(project.status)}
          {#if project.openTaskCount > 0}
            · {m.graph_timeline_project_open_loops({ count: project.openTaskCount })}
          {/if}
          {#if project.targetDate}
            · {m.graph_timeline_project_deadline({
              date: new Date(project.targetDate).toLocaleDateString(),
            })}
          {/if}
        </p>
        {#if data.documents.length > 0}
          <!-- The project's documents are Drive files (wish f3fc516e). -->
          <nav
            class="mt-2 flex flex-wrap items-center gap-1.5 text-xs"
            data-testid="project-documents"
            aria-label={m.memory_tab_notes()}
          >
            <span class="text-muted-foreground">{m.memory_tab_notes()}:</span>
            {#each data.documents as doc (doc.id)}
              <Button size="xs"
                href={resolve(`/drive/file/${doc.id}`)}
                variant="secondary"
                class="max-w-56 font-normal"
                data-testid="project-document-link"
              >
                <FileTextIcon class="size-3 shrink-0" aria-hidden="true" />
                <span class="truncate">{doc.title || doc.preview || doc.id}</span>
              </Button>
            {/each}
          </nav>
        {/if}
        {#if data.assignedTasks.length > 0}
          <!-- Tasks assigned between members in this project (drizzle/0258): read-only, with who is responsible. -->
          <section class="mt-2 text-xs" data-testid="project-assigned-tasks" aria-label={m.memory_project_assigned_tasks()}>
            <span class="text-muted-foreground">{m.memory_project_assigned_tasks()}:</span>
            <ul class="mt-1 flex flex-col gap-0.5">
              {#each data.assignedTasks as task (task.id)}
                <li data-testid="project-assigned-task" class:text-muted-foreground={task.status === 'done'}>
                  <span class:line-through={task.status === 'done'}>{task.title}</span>
                  · {m.memory_project_assigned_task_to({ name: task.assignee.name })}
                  {#if task.dueOn}· {task.dueOn}{/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-1" class:hidden={readOnly}>
        {#if project.status === 'active'}
          <Button size="icon"
            type="button"
            variant="ghost"
            class="text-destructive hover:bg-destructive/10"
            aria-label={m.graph_timeline_delete_project()}
            onclick={() => (dismissOpen = true)}
          >
            <Trash2 class="size-4" strokeWidth={2} aria-hidden="true" />
          </Button>
        {/if}
        {#if canCompleteProject(completable, data.editable)}
          <Button
            type="button"
            variant={completeIsProminent(completable) ? 'default' : 'outline'}
            class="shrink-0"
            disabled={completing}
            onclick={() => void completeProject()}
            data-testid="project-complete"
          >
            <CircleCheckIcon class="size-3.5" strokeWidth={2} aria-hidden="true" />
            {m.memory_project_complete()}
          </Button>
        {/if}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={m.graph_timeline_edit_project()}
          onclick={() => (editOpen = true)}
        >
          <PencilLine class="size-4" strokeWidth={2} aria-hidden="true" />
        </Button>
      </div>
    </div>
    {#if completedNow && project.status === 'completed'}
      <p class="flex items-center gap-1.5 text-xs text-foreground" role="status" data-testid="project-completed-note">
        <CircleCheckIcon class="size-4 text-primary" strokeWidth={2} aria-hidden="true" />
        {m.memory_project_completed_note()}
      </p>
    {/if}
    {#if completeError}
      <p role="alert" class="text-xs text-destructive" data-testid="project-complete-error">{completeError}</p>
    {/if}

    <div class="flex flex-wrap items-center gap-2">
      <div
        class="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
        role="tablist"
        aria-label={m.graph_timeline_project_views_aria()}
      >
        <Button
          variant="ghost"
          size="xs"
          role="tab"
          class={viewPillClass(viewMode === 'list')}
          aria-selected={viewMode === 'list'}
          onclick={() => void setViewMode('list')}
        >
          {m.graph_timeline_project_view_list()}
        </Button>
        <Button
          variant="ghost"
          size="xs"
          role="tab"
          class={viewPillClass(viewMode === 'timeline')}
          aria-selected={viewMode === 'timeline'}
          onclick={() => void setViewMode('timeline')}
        >
          {m.graph_timeline_project_view_timeline()}
        </Button>
        {#if !readOnly}
          <Button
            variant="ghost"
            size="xs"
            role="tab"
            class={viewPillClass(viewMode === 'kanban')}
            aria-selected={viewMode === 'kanban'}
            onclick={() => void setViewMode('kanban')}
          >
            {m.graph_timeline_project_view_kanban()}
          </Button>
        {/if}
      </div>

      <div
        class="inline-flex items-center gap-0.5 rounded-full bg-muted p-0.5"
        role="tablist"
        aria-label={m.graph_timeline_project_status_filter_aria()}
        data-testid="project-status-filter"
      >
        {#each statusFilterOptions as option (option.value)}
          <Button
            variant="ghost"
            size="xs"
            role="tab"
            class={viewPillClass(statusFilter === option.value)}
            aria-selected={statusFilter === option.value}
            aria-label={option.label}
            onclick={() => void setStatusFilter(option.value)}
            data-testid="project-status-filter-{option.value}"
          >
            {option.label}
          </Button>
        {/each}
      </div>
    </div>

    {#if !readOnly}
      <MemoryPrivateSwitch
        id="project-private"
        kind="project"
        checked={isPrivate}
        disabled={visibilityBusy}
        onchange={(next) => void changeVisibility(next)}
      />
      {#if visibilityError}
        <ErrorNotice
          class="text-xs"
          error={visibilityError.error}
          agent={visibilityError.agent}
          attempted="Switching a project between private and shared"
        />
      {/if}
    {/if}

    <div
      class="border-border bg-muted/10 flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
      class:hidden={!data.canTidy}
      data-testid="project-review-panel"
    >
      <p class="text-muted-foreground min-w-0 flex-1 text-xs leading-snug">
        {readOnly
          ? m.graph_timeline_project_review_hint_colleague({ name: data.owner.name })
          : m.graph_timeline_project_review_hint()}
      </p>
      <Button
        type="button"
        disabled={reviewing}
        onclick={() => void openReview()}
        data-testid="project-review"
      >
        {#if reviewing}
          <LoaderCircleIcon class="size-3.5 animate-spin" aria-hidden="true" />
          {m.graph_timeline_project_review_working()}
        {:else}
          <SparklesIcon class="size-3.5" aria-hidden="true" />
          {m.graph_timeline_project_review()}
        {/if}
      </Button>
    </div>

    {#if reviewError}
      <ErrorNotice
        class="text-xs"
        error={reviewError.error}
        agent={reviewError.agent}
        attempted="Reviewing a project with the AI"
      />
    {/if}
  </header>

  <div class="relative mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
    {#if viewMode === 'list'}
      <ProjectListView
        items={visibleItems}
        selectedItemId={selectedItem?.id ?? null}
        {updatingEventId}
        {readOnly}
        onSelect={(item) => (selectedItem = item)}
        onQuickAction={(id, action) => void onQuickAction(id, action)}
      />
    {:else if viewMode === 'timeline'}
      <ProjectGanttView
        project={{ ...project, label: displayLabel }}
        items={visibleItems}
        selectedItemId={selectedItem?.id ?? null}
        onSelect={(item) => {
          if (!readOnly) selectedItem = item
        }}
      />
    {:else}
      <ProjectKanbanView
        items={visibleItems}
        selectedItemId={selectedItem?.id ?? null}
        {updatingEventId}
        onSelect={(item) => (selectedItem = item)}
        onQuickAction={(id, action) => void onQuickAction(id, action)}
      />
    {/if}
  </div>

  <TemporalEventDetail
    item={selectedItem}
    timeZone={data.preferredTimezone}
    {updatingEventId}
    {actionBusy}
    {lastActionSummary}
    onQuickAction={(id, action) => void onQuickAction(id, action)}
    onInstruction={(id, instruction) => void onInstruction(id, instruction)}
    onDelete={(id) => void onDeleteTask(id)}
    onClose={() => (selectedItem = null)}
  />

  <TimelineEditProjectDialog
    bind:open={editOpen}
    project={{ entityId: project.entityId, label: displayLabel }}
    onClose={() => (editOpen = false)}
    onUpdated={(updated) => {
      projectLabelOverride = updated.label
      editOpen = false
    }}
  />

  {#if reviewOpen && reviewPayload}
    <ProjectReviewDialog
      bind:open={reviewOpen}
      projectEntityId={project.entityId}
      review={reviewPayload}
      onClose={() => {
        reviewOpen = false
      }}
      onApplied={() => {
        reviewOpen = false
        void reloadProject()
      }}
    />
  {/if}
  <AlertDialog.Root bind:open={dismissOpen}>
    <AlertDialog.Content data-testid="project-delete-confirm">
      <AlertDialog.Header>
        <AlertDialog.Title>{m.graph_timeline_delete_project_title()}</AlertDialog.Title>
        <AlertDialog.Description>
          {m.graph_timeline_delete_project_description({ name: displayLabel })}
        </AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel class="rounded-[4px]">{m.graph_dialog_cancel()}</AlertDialog.Cancel>
        <AlertDialog.Action onclick={() => void confirmDismiss()}>
          {m.graph_timeline_delete_project()}
        </AlertDialog.Action>
      </AlertDialog.Footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
</div>
