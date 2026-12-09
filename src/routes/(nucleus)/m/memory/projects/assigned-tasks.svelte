<script lang="ts">
  import { enhance } from '$app/forms'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import type { ShownError } from '$lib/errors/agent-report'
  import { metaLine, updateLine } from '$lib/memory/assigned-task-format'
  import { m } from '$lib/paraglide/messages.js'
  import type { AssignedTaskView, TaskLists } from '$lib/server/memory/assigned-tasks/service'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * Memory › Tasks: the tasks assigned between members — to this person, and
   * by them. Not their private Memory: a company-level record the two people
   * share (title, context, due day, comments). The assignee marks a task done;
   * either side comments; "Got it" acknowledges what is new (the assigner's
   * feedback when the assignee completed or commented). Each form posts to this
   * page's actions; `formError` is the refusal for one task, if any.
   */
  let {
    assigned,
    action = '',
    formError = null,
  }: {
    assigned: TaskLists
    /** Where the forms post: '' on the tasks page itself. */
    action?: string
    formError?: ({ taskId: string } & ShownError) | null
  } = $props()

  const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  /**
   * A done task with nothing new left to acknowledge is closed: once Got it
   * saved the seen mark (memory.tasks seen, server-side, per person) it leaves
   * this list so the space is free. Open tasks stay — they are still work.
   */
  const stillOpen = (t: AssignedTaskView) => t.status !== 'done' || t.update !== null
  const groups = $derived(
    [
      { id: 'to-me', label: m.memory_assigned_to_you(), tasks: assigned.assignedToMe.filter(stillOpen) },
      { id: 'by-me', label: m.memory_assigned_by_you(), tasks: assigned.assignedByMe.filter(stillOpen) },
    ].filter((g) => g.tasks.length > 0),
  )

  const pill =
    'inline-flex h-8 shrink-0 items-center rounded-full px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
  /** Each task's comment field, for dictation. */
  const commentEls = $state<Record<string, HTMLInputElement>>({})
</script>

{#snippet card(task: AssignedTaskView)}
  <li
    class="flex min-w-0 flex-col gap-2 rounded-2xl bg-card p-4"
    data-testid="assigned-task"
    data-task-id={task.id}
    id="assigned-{task.id}"
  >
    <div class="flex min-w-0 items-start justify-between gap-3">
      <div class="min-w-0">
        <h3
          class="text-[15px] leading-snug font-medium wrap-break-word {task.status === 'done'
            ? 'text-muted-foreground line-through'
            : ''}"
        >
          {task.title}
        </h3>
        <p class="text-sm text-muted-foreground" data-testid="assigned-task-meta">
          {metaLine(task)}
        </p>
        {#if task.project}
          <a
            href={resolve(`/m/memory/projects/${task.project.id}`)}
            class="text-sm text-muted-foreground underline-offset-2 hover:underline"
            data-testid="assigned-task-project">{m.memory_assigned_project({ label: task.project.label })}</a
          >
        {/if}
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        {#if task.update}
          <form method="POST" action="{action}?/seen" use:enhance>
            <input type="hidden" name="task_id" value={task.id} />
            <button
              type="submit"
              class="{pill} bg-muted text-foreground hover:bg-muted/70"
              data-testid="assigned-task-seen">{m.memory_assigned_got_it()}</button
            >
          </form>
        {/if}
        {#if task.role === 'assignee' && task.status === 'open'}
          <form method="POST" action="{action}?/complete" use:enhance>
            <input type="hidden" name="task_id" value={task.id} />
            <button
              type="submit"
              class="{pill} bg-primary text-primary-foreground hover:opacity-85"
              data-testid="assigned-task-done">{m.memory_assigned_done()}</button
            >
          </form>
        {/if}
      </div>
    </div>
    {#if task.update}
      <p class="text-sm" data-testid="assigned-task-update">
        <span
          class="mr-1.5 inline-block size-2 rounded-full bg-coral align-middle"
          aria-hidden="true"
        ></span>{updateLine(task)}
      </p>
    {/if}
    {#if task.context}
      <p class="text-sm whitespace-pre-line wrap-break-word" data-testid="assigned-task-context">
        {task.context}
      </p>
    {/if}
    {#if task.comments.length > 0}
      <ol class="flex flex-col gap-1.5 border-l border-border pl-3" aria-label={m.memory_assigned_comments()}>
        {#each task.comments as comment (comment.id)}
          <li class="text-sm wrap-break-word" data-testid="assigned-task-comment">
            <span class="font-medium">{comment.author.name}</span>
            <time class="text-muted-foreground" datetime={comment.at}
              >{when.format(new Date(comment.at))}</time
            >
            <span class="block whitespace-pre-line">{comment.body}</span>
          </li>
        {/each}
      </ol>
    {/if}
    <form
      method="POST"
      action="{action}?/comment"
      use:enhance
      class="flex min-w-0 items-center gap-1.5"
    >
      <input type="hidden" name="task_id" value={task.id} />
      <label class="sr-only" for="comment-{task.id}">{m.memory_assigned_comment_on({ title: task.title })}</label>
      <DictationField
        field={commentEls[task.id] ?? null}
        kind="input"
        testid="comment-{task.id}-voice"
        class="flex-1"
      >
        <input
          bind:this={commentEls[task.id]}
          id="comment-{task.id}"
          name="body"
          required
          maxlength="4000"
          placeholder={m.memory_assigned_comment_placeholder()}
          class="h-8 w-full min-w-0 rounded-full border border-input bg-background pr-9 pl-3.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </DictationField>
      <button type="submit" class="{pill} bg-muted text-foreground hover:bg-muted/70"
        >{m.memory_assigned_comment()}</button
      >
    </form>
    {#if formError?.taskId === task.id}
      <ErrorNotice
        error={formError.error}
        agent={formError.agent}
        attempted="Updating an assigned task on /m/memory/projects#todos"
      />
    {/if}
  </li>
{/snippet}

{#if groups.length > 0}
  <section
    id="assigned"
    class="flex min-w-0 scroll-mt-6 flex-col gap-4"
    data-testid="assigned-tasks"
  >
    {#each groups as group (group.id)}
      <div class="flex min-w-0 flex-col gap-2" data-testid="assigned-tasks-{group.id}">
        <h2 class="text-sm font-medium text-muted-foreground">{group.label}</h2>
        <ul class="flex flex-col gap-2">
          {#each group.tasks as task (task.id)}
            {@render card(task)}
          {/each}
        </ul>
      </div>
    {/each}
  </section>
{/if}
