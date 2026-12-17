<script lang="ts">
  import type { TemporalEventListItem } from '../api/temporal-events/+server'
  import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle'
  import XIcon from '@lucide/svelte/icons/x'
  import { resolve } from '$app/paths'
  import MemorySurfaceDrawer from '$lib/components/memory-surface-drawer.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Drawer from '$lib/components/ui/drawer'
  import { Input } from '$lib/components/ui/input'
  import { Textarea } from '$lib/components/ui/textarea'
  import { graphKindLabel } from '$lib/graph/graph-i18n'
  import { m } from '$lib/paraglide/messages.js'
  import TemporalEventDeleteButton from './temporal-event-delete-button.svelte'
  import TemporalEventStatusButton from './temporal-event-status-button.svelte'
  import {
    canArchiveTemporalEvent,
    completedEventSummaryClass,
    formatWhen,
    formatCreatedDate,
    isTemporalEventCompleted,
  } from './temporal-events-utils'

  type Props = {
    item: TemporalEventListItem | null
    timeZone?: string
    updatingEventId?: string | null
    actionBusy?: boolean
    lastActionSummary?: string | null
    eventNotificationsEnabled?: boolean
    eventReminderLeadMinutes?: number
    onQuickAction: (eventId: string, action: 'mark_done' | 'reopen' | 'archive') => void
    onInstruction: (eventId: string, instruction: string) => void
    onDelete: (eventId: string) => void
    /** Store a new text for the task's source thought, verbatim (memory.edit_thought text). */
    onEditThought?: (thoughtId: string, text: string) => void
    onAssignAgent?: () => void
    showAssignAgent?: boolean
    onClose?: () => void
  }

  let {
    item,
    timeZone,
    updatingEventId = null,
    actionBusy = false,
    lastActionSummary = null,
    eventNotificationsEnabled = false,
    eventReminderLeadMinutes = 10,
    onQuickAction,
    onInstruction,
    onDelete,
    onEditThought,
    onAssignAgent,
    showAssignAgent = false,
    onClose,
  }: Props = $props()

  let instruction = $state('')
  let thoughtDraft = $state<string | null>(null)
  // The draft belongs to one thought: picking another task shows that one's text, not this draft.
  let draftThoughtId = $state<string | null>(null)
  const editingThought = $derived(
    thoughtDraft !== null && item !== null && draftThoughtId === item.thoughtId,
  )

  const drawerOpen = $derived(item !== null)
  const completed = $derived(item ? isTemporalEventCompleted(item) : false)
  const busy = $derived(actionBusy || (item !== null && updatingEventId === item.id))
  const pushReminderScheduled = $derived(
    item !== null && eventNotificationsEnabled && !completed && !!item.startAt,
  )

  function onDrawerOpenChange(open: boolean) {
    if (!open) {
      thoughtDraft = null
      onClose?.()
    }
  }

  function saveThought() {
    if (!item || !editingThought || thoughtDraft === null || busy || !onEditThought) return
    const text = thoughtDraft.trim()
    if (!text) return
    thoughtDraft = null
    if (text !== item.thoughtText.trim()) onEditThought(item.thoughtId, text)
  }

  function submitInstruction() {
    if (!item) return
    const text = instruction.trim()
    if (!text || busy) return
    onInstruction(item.id, text)
    instruction = ''
  }
</script>

<MemorySurfaceDrawer open={drawerOpen} onOpenChange={onDrawerOpenChange}>
  {#if item}
    <Drawer.Description class="sr-only">{m.graph_temporal_detail_aria()}</Drawer.Description>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-10" data-vaul-no-drag>
      <div class="mb-3 flex flex-wrap items-start justify-between gap-2">
        <Drawer.Header class="min-w-0 flex-1 space-y-1 p-0 text-left">
          <p class="text-muted-foreground text-xs font-medium tracking-wide uppercase">
            {m.graph_temporal_kind()}
          </p>
          <Drawer.Title
            class="text-foreground text-sm font-semibold {completedEventSummaryClass(completed)}"
          >
            {item.semanticSummary}
          </Drawer.Title>
          <p class="text-muted-foreground font-mono text-xs">
            {item.startAt
              ? m.memory_timeline_list_due_created({ when: formatWhen(item, timeZone), created: formatCreatedDate(item) })
              : m.memory_timeline_list_created({ created: formatCreatedDate(item) })}
          </p>
          {#if item.projectEntityId && item.projectLabel}
            <!-- The task's project, one click away (it was the Overview tab's pill before). -->
            <p class="text-sm">
              <span class="text-muted-foreground">{m.memory_task_project()}:</span>
              <a
                href={resolve('/(nucleus)/m/memory/projects/[entityId]', {
                  entityId: item.projectEntityId,
                })}
                class="rounded-sm text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60"
                data-testid="temporal-event-project"
              >
                {item.projectLabel}
              </a>
            </p>
          {/if}
        </Drawer.Header>
        <Drawer.Close
          class="text-destructive hover:bg-destructive/10 shrink-0 rounded-md p-1.5 transition-colors -ring focus-visible:ring-1 focus-visible:outline-none"
          aria-label={m.graph_close()}
        >
          <XIcon class="size-4" aria-hidden="true" />
        </Drawer.Close>
      </div>

      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          {#if completed}
            <span
              class="text-muted-foreground rounded-sm border border-border px-2 py-0.5 font-mono text-xs uppercase"
            >
              {m.graph_temporal_done()}
            </span>
          {:else}
            <span class="text-muted-foreground font-mono text-xs uppercase"
              >{m.graph_temporal_status_open()}</span
            >
          {/if}
        </div>
        <div class="flex flex-wrap items-center gap-2">
          {#if showAssignAgent && onAssignAgent}
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="h-8 text-xs"
              disabled={busy}
              onclick={() => onAssignAgent()}
            >
              {m.graph_timeline_assign_agent()}
            </Button>
          {/if}
          <TemporalEventStatusButton
            {item}
            {updatingEventId}
            onQuickAction={(id, action) => onQuickAction(id, action)}
          />
          {#if canArchiveTemporalEvent(item)}
            <Button
              type="button"
              variant="outline"
              size="sm"
              class="h-8 text-xs"
              disabled={busy}
              onclick={() => onQuickAction(item.id, 'archive')}
            >
              {m.graph_temporal_cancel()}
            </Button>
          {/if}
          <TemporalEventDeleteButton
            summary={item.semanticSummary}
            disabled={busy}
            onConfirm={() => onDelete(item.id)}
          />
        </div>
      </div>

      <form
        class="mb-3 flex gap-2"
        onsubmit={(e) => {
          e.preventDefault()
          submitInstruction()
        }}
      >
        <Input
          bind:value={instruction}
          placeholder={m.graph_temporal_instruction_placeholder()}
          class="h-8 flex-1 text-sm"
          containerClass="flex-1"
          disabled={busy}
        />
        <Button
          type="submit"
          size="sm"
          class="h-8 shrink-0 text-xs"
          disabled={busy || !instruction.trim()}
        >
          {#if busy}
            <LoaderCircleIcon class="size-3.5 animate-spin" aria-hidden="true" />
          {/if}
          {m.graph_temporal_apply()}
        </Button>
      </form>

      {#if lastActionSummary}
        <p class="text-muted-foreground mb-3 font-sans text-xs">{lastActionSummary}</p>
      {/if}

      <dl class="grid gap-x-4 gap-y-2 font-mono text-xs sm:grid-cols-2">
        <div>
          <dt class="text-muted-foreground text-xs uppercase">{m.graph_temporal_kind()}</dt>
          <dd class="text-foreground">{graphKindLabel(item.kind)}</dd>
        </div>
        <div>
          <dt class="text-muted-foreground text-xs uppercase">
            {m.graph_temporal_precision()}
          </dt>
          <dd class="text-foreground">{item.timePrecision}</dd>
        </div>
        {#if pushReminderScheduled}
          <div class="sm:col-span-2">
            <dt class="text-muted-foreground text-xs uppercase">
              {m.graph_timeline_push_notify()}
            </dt>
            <dd class="text-foreground">
              {m.graph_timeline_push_reminder({ minutes: eventReminderLeadMinutes })}
            </dd>
          </div>
        {/if}
        {#if item.sourceTextSpan}
          <div>
            <dt class="text-muted-foreground text-xs uppercase">{m.graph_temporal_phrase()}</dt>
            <dd class="text-foreground">"{item.sourceTextSpan}"</dd>
          </div>
        {/if}
        <div>
          <dt class="text-muted-foreground text-xs uppercase">{m.graph_temporal_graph()}</dt>
          <dd class="text-foreground">{item.graphSyncStatus}</dd>
        </div>
        {#if item.snoozedUntil}
          <div>
            <dt class="text-muted-foreground text-xs uppercase">
              {m.graph_timeline_snooze_until()}
            </dt>
            <dd class="text-foreground">
              {formatWhen({ ...item, startAt: item.snoozedUntil }, timeZone)}
            </dd>
          </div>
        {/if}
        {#if item.recurrenceRule}
          <div class="sm:col-span-2">
            <dt class="text-muted-foreground text-xs uppercase">
              {m.graph_timeline_recurrence()}
            </dt>
            <dd class="text-foreground break-all font-sans text-xs">{item.recurrenceRule}</dd>
          </div>
        {/if}
        {#if item.energyLevel}
          <div>
            <dt class="text-muted-foreground text-xs uppercase">{m.graph_timeline_energy()}</dt>
            <dd class="text-foreground">{item.energyLevel}</dd>
          </div>
        {/if}
        {#if item.durationMinutes}
          <div>
            <dt class="text-muted-foreground text-xs uppercase">
              {m.graph_timeline_duration()}
            </dt>
            <dd class="text-foreground">
              {m.graph_timeline_duration_min({ minutes: item.durationMinutes })}
            </dd>
          </div>
        {/if}
        {#if item.contextTags?.length}
          <div class="sm:col-span-2">
            <dt class="text-muted-foreground text-xs uppercase">
              {m.graph_timeline_contexts()}
            </dt>
            <dd class="text-foreground">{item.contextTags.join(', ')}</dd>
          </div>
        {/if}
        {#if item.recurrenceRule && item.kind === 'reminder'}
          <div>
            <dt class="text-muted-foreground text-xs uppercase">{m.graph_timeline_habit()}</dt>
            <dd class="text-foreground">{m.graph_timeline_habit()}</dd>
          </div>
        {/if}
        <div class="sm:col-span-2">
          <dt class="text-muted-foreground flex items-center gap-2 text-xs uppercase">
            {m.graph_temporal_source_thought()}
            {#if onEditThought && !editingThought}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                class="h-6 px-2 text-xs normal-case"
                disabled={busy}
                data-testid="temporal-event-thought-edit"
                onclick={() => {
                  draftThoughtId = item.thoughtId
                  thoughtDraft = item.thoughtText
                }}
              >
                {m.graph_temporal_thought_edit()}
              </Button>
            {/if}
          </dt>
          {#if editingThought && thoughtDraft !== null}
            <dd>
              <form
                class="flex flex-col gap-2"
                onsubmit={(e) => {
                  e.preventDefault()
                  saveThought()
                }}
              >
                <Textarea
                  bind:value={thoughtDraft}
                  rows={4}
                  class="font-sans text-xs"
                  aria-label={m.graph_temporal_source_thought()}
                  data-testid="temporal-event-thought-text"
                />
                <div class="flex gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    class="h-8 text-xs"
                    disabled={busy || !thoughtDraft.trim()}
                    data-testid="temporal-event-thought-save"
                  >
                    {m.graph_temporal_thought_save()}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="h-8 text-xs"
                    data-testid="temporal-event-thought-cancel"
                    onclick={() => (thoughtDraft = null)}
                  >
                    {m.graph_temporal_thought_cancel()}
                  </Button>
                </div>
              </form>
            </dd>
          {:else}
            <dd class="text-foreground font-sans text-xs leading-relaxed">{item.thoughtText}</dd>
          {/if}
        </div>
      </dl>
    </div>
  {/if}
</MemorySurfaceDrawer>
