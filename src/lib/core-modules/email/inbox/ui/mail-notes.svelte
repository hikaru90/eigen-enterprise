<script lang="ts">
  import type { MailNotes } from '../view'
  import type { SubmitFunction } from '@sveltejs/kit'
  import Check from '@lucide/svelte/icons/check'
  import { enhance } from '$app/forms'
  import BrainNote from '$lib/components/brain-note.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'

  /** Above a mail's text: the to-dos the AI found (one click makes one your task), or a short summary. */
  let { notes, submit, busy = false }: { notes: MailNotes; submit: SubmitFunction; busy?: boolean } = $props()
</script>

<!-- The brain wrote this: the company brain's yellow note (wish 12-10). -->
<BrainNote
  class="border-b border-border"
  heading="{notes.todos.length > 0 ? m.email_notes_todos() : m.email_notes_summary()} · {m.email_notes_by_ai()}"
  label={m.email_notes_label()}
  testid="mail-notes"
>
  {#if notes.todos.length > 0}
    <ul class="mt-1.5 flex flex-col gap-1.5">
      {#each notes.todos as todo (todo.id)}
        <li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
          <span class="min-w-0 flex-1 {todo.taken ? 'text-muted-foreground' : ''}">{todo.text}</span>
          {#if todo.taken}
            <span class="inline-flex items-center gap-1 text-xs text-muted-foreground"
              ><Check class="size-3.5" aria-hidden="true" />{todo.taken === 'me'
                ? m.email_notes_task_mine()
                : m.email_notes_task_other()}</span
            >
          {:else}
            <form method="POST" action="?/todoTask" use:enhance={submit}>
              <input type="hidden" name="todoId" value={todo.id} />
              <Button type="submit" size="sm" variant="outline" disabled={busy} aria-label={m.email_notes_make_task_of({ todo: todo.text })}
                >{m.email_notes_make_task()}</Button
              >
            </form>
          {/if}
        </li>
      {/each}
    </ul>
  {:else if notes.summary}
    <p class="mt-1 text-sm">{notes.summary}</p>
  {/if}
</BrainNote>
