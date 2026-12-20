<script lang="ts">
  import CheckIcon from '@lucide/svelte/icons/check'
  import { onMount } from 'svelte'
  import { enhance } from '$app/forms'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import UserAvatar from '$lib/components/user-avatar.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { metaLine, updateLine } from '$lib/memory/assigned-task-format'
  import { m } from '$lib/paraglide/messages.js'
  import type { AssignedTaskView } from '$lib/server/memory/assigned-tasks/service'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * Memory › Tasks: one task assigned between members, as a row of the grouped list — a company-level
   * record the two people share, not anyone's private Memory. The assignee ticks it done; the row
   * opens to its context, comments (either side writes) and "Got it" for what is new. Opens by
   * itself when the page is opened at #assigned-<id> (dashboard, notifications) or its form failed.
   */
  let {
    task,
    action = '',
    formError = null,
  }: {
    task: AssignedTaskView
    /** Where the forms post: '' on the tasks page itself. */
    action?: string
    formError?: ({ taskId: string } & ShownError) | null
  } = $props()

  let opened = $state(false)
  let row = $state<HTMLLIElement | null>(null)
  let commentEl = $state<HTMLInputElement | null>(null)

  const done = $derived(task.status === 'done')
  const failed = $derived(formError?.taskId === task.id ? formError : null)
  const open = $derived(opened || failed !== null)
  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const pill =
    'inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

  onMount(() => {
    if (location.hash === `#assigned-${task.id}`) {
      opened = true
      row?.scrollIntoView({ block: 'center' })
    }
  })
</script>

<li
  bind:this={row}
  id="assigned-{task.id}"
  role="option"
  aria-selected={open}
  class="scroll-mt-6 border-b border-border last:border-b-0 {open ? 'bg-muted/30' : ''}"
  data-testid="assigned-task"
  data-task-id={task.id}
>
  <div class="flex w-full items-start gap-4 py-2 pr-5 pl-5">
    <div class="shrink-0 pt-0.5">
      {#if task.role === 'assignee' && !done}
        <form method="POST" action="{action}?/complete" use:enhance>
          <input type="hidden" name="task_id" value={task.id} />
          <button
            type="submit"
            class="grid size-5 place-items-center rounded-full border-2 border-muted-foreground/50 text-transparent transition-colors outline-none hover:border-primary hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={m.memory_assigned_done()}
            title={m.memory_assigned_done()}
            data-testid="assigned-task-done"><CheckIcon class="size-3" /></button
          >
        </form>
      {:else if done}
        <span class="grid size-5 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden="true"
          ><CheckIcon class="size-3" /></span
        >
      {:else}
        <!-- Given to someone else: theirs to tick. -->
        <span class="block size-5 rounded-full border-2 border-dashed border-muted-foreground/40" aria-hidden="true"></span>
      {/if}
    </div>
    <button
      type="button"
      class="flex min-w-0 flex-1 flex-col gap-1 rounded-md py-0.5 pl-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-expanded={open}
      aria-controls="assigned-{task.id}-details"
      aria-label={m.tasks_details({ title: task.title })}
      onclick={() => (opened = !open)}
    >
      <span
        class="text-sm leading-snug wrap-break-word {done ? 'text-muted-foreground line-through' : 'text-foreground'}"
        >{task.title}</span
      >
      <span class="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span data-testid="assigned-task-meta">{metaLine(task)}</span>
        {#if task.comments.length > 0}
          <span aria-hidden="true">·</span>
          <span>{m.tasks_comment_count({ count: task.comments.length })}</span>
        {/if}
      </span>
      {#if task.update}
        <span class="text-xs text-foreground" data-testid="assigned-task-update">
          <span class="mr-1.5 inline-block size-2 rounded-full bg-coral align-middle" aria-hidden="true"
          ></span>{updateLine(task)}
        </span>
      {/if}
    </button>
    <UserAvatar name={task.assignee.name} size="xs" round class="mt-0.5 shrink-0" />
  </div>

  {#if open}
    <div id="assigned-{task.id}-details" class="flex min-w-0 flex-col gap-2 pr-5 pb-3 pl-14">
      {#if task.update}
        <form method="POST" action="{action}?/seen" use:enhance>
          <input type="hidden" name="task_id" value={task.id} />
          <button type="submit" class="{pill} bg-muted text-foreground hover:bg-muted/70" data-testid="assigned-task-seen"
            >{m.memory_assigned_got_it()}</button
          >
        </form>
      {/if}
      {#if task.context}
        <p class="text-sm whitespace-pre-line wrap-break-word" data-testid="assigned-task-context">{task.context}</p>
      {/if}
      {#if task.comments.length > 0}
        <ol class="flex flex-col gap-1.5 border-l border-border pl-3" aria-label={m.memory_assigned_comments()}>
          {#each task.comments as comment (comment.id)}
            <li class="text-sm wrap-break-word" data-testid="assigned-task-comment">
              <span class="font-medium">{comment.author.name}</span>
              <time class="text-muted-foreground" datetime={comment.at}>{when.format(new Date(comment.at))}</time>
              <span class="block whitespace-pre-line">{comment.body}</span>
            </li>
          {/each}
        </ol>
      {/if}
      <form method="POST" action="{action}?/comment" use:enhance class="flex min-w-0 items-center gap-1.5">
        <input type="hidden" name="task_id" value={task.id} />
        <label class="sr-only" for="comment-{task.id}">{m.memory_assigned_comment_on({ title: task.title })}</label>
        <DictationField field={commentEl} kind="input" testid="comment-{task.id}-voice" class="flex-1">
          <input
            bind:this={commentEl}
            id="comment-{task.id}"
            name="body"
            required
            maxlength="4000"
            placeholder={m.memory_assigned_comment_placeholder()}
            class="h-8 w-full min-w-0 rounded-full border border-input bg-background pr-9 pl-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </DictationField>
        <button type="submit" class="{pill} bg-muted text-foreground hover:bg-muted/70">{m.memory_assigned_comment()}</button>
      </form>
      {#if failed}
        <ErrorNotice error={failed.error} agent={failed.agent} attempted="Updating an assigned task on /m/memory/tasks" />
      {/if}
    </div>
  {/if}
</li>
