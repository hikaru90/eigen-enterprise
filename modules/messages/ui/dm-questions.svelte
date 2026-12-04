<script lang="ts" module>
  /** What the DM shows of one team question (a slice of questions.list's view). */
  export type DmQuestion = {
    id: string
    text: string
    mine: boolean
    answers: Array<{ id: string }>
  }
</script>

<script lang="ts">
  import MessageCircleQuestion from '@lucide/svelte/icons/message-circle-question-mark'
  import { onMount } from 'svelte'
  import { resolve } from '$app/paths'
  import { m as msg } from '$lib/paraglide/messages.js'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * Questions in a DM (wish: "I don't see questions in Messages, for each person"):
   * a header button with the count of open questions the two asked each other by
   * name, opening a small panel that lists them and asks this person one in place.
   * Answering stays on the questions page. `load` / `ask` are the page's calls to
   * /api/messages/questions/[personId] (questions.list with_person / questions.ask).
   */
  let {
    person,
    load,
    ask,
  }: {
    person: { id: string; name: string }
    load: (personId: string) => Promise<DmQuestion[]>
    ask: (personId: string, text: string) => Promise<void>
  } = $props()

  let questions = $state<DmQuestion[] | null>(null)
  let open = $state(false)
  let text = $state('')
  let sending = $state(false)
  let asked = $state(false)
  let error = $state<string | null>(null)
  let inputEl = $state<HTMLInputElement | null>(null)

  async function refresh() {
    try {
      questions = await load(person.id)
    } catch (err) {
      error = `${msg.messages_dm_questions_load_failed()}: ${err instanceof Error ? err.message : String(err)}`
    }
  }

  onMount(() => {
    void refresh()
  })

  async function submit(e: SubmitEvent) {
    e.preventDefault()
    const q = text.trim()
    if (!q || sending) return
    sending = true
    error = null
    asked = false
    try {
      await ask(person.id, q)
      text = ''
      asked = true
      await refresh()
    } catch (err) {
      error = `${msg.messages_dm_questions_ask_failed()}: ${err instanceof Error ? err.message : String(err)}`
    } finally {
      sending = false
    }
  }

  const count = $derived(questions?.length ?? 0)
</script>

<div class="relative shrink-0">
  <button
    type="button"
    class="flex h-8 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-semibold hover:bg-foreground/[0.04]"
    aria-label={msg.messages_dm_questions_label({ name: person.name })}
    title={msg.messages_dm_questions_label({ name: person.name })}
    aria-expanded={open}
    data-testid="messages-dm-questions"
    data-count={count}
    onclick={() => (open = !open)}
  >
    <MessageCircleQuestion class="size-4" aria-hidden="true" />
    <span class="hidden sm:inline">{msg.messages_dm_questions()}</span>
    {#if count > 0}
      <span class="tabular-nums" data-testid="messages-dm-questions-count">{count}</span>
    {/if}
  </button>
  {#if open}
    <div
      class="absolute top-full right-0 z-30 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover p-1 shadow-lg"
      data-testid="messages-dm-questions-panel"
    >
      <p class="px-2 pt-1.5 pb-1 text-xs font-semibold text-muted-foreground">
        {msg.messages_dm_questions_label({ name: person.name })}
      </p>
      {#if questions && questions.length > 0}
        <ul class="max-h-60 overflow-y-auto">
          {#each questions as q (q.id)}
            <li class="rounded-md px-2 py-1.5" data-testid="messages-dm-question">
              <p class="text-xs text-muted-foreground">
                {q.mine
                  ? msg.messages_dm_questions_from_you()
                  : msg.messages_dm_questions_from_them({ name: person.name })}
              </p>
              <p class="text-sm break-words">{q.text}</p>
            </li>
          {/each}
        </ul>
      {:else if questions}
        <p
          class="px-2 py-1.5 text-sm text-muted-foreground"
          data-testid="messages-dm-questions-empty"
        >
          {msg.messages_dm_questions_empty()}
        </p>
      {/if}
      <form
        class="flex gap-1 border-t border-border p-1 pt-2 mt-1"
        onsubmit={submit}
        data-testid="messages-dm-questions-ask"
      >
        <DictationField
          field={inputEl}
          kind="input"
          testid="messages-dm-questions-voice"
          class="flex-1"
        >
          <input
            bind:this={inputEl}
            class="h-8 w-full min-w-0 rounded-md border border-border bg-background pr-9 pl-2 text-sm"
            aria-label={msg.messages_dm_questions_ask_label({ name: person.name })}
            placeholder={msg.messages_dm_questions_ask_placeholder({ name: person.name })}
            maxlength="500"
            bind:value={text}
            data-testid="messages-dm-questions-input"
          />
        </DictationField>
        <button
          type="submit"
          class="h-8 shrink-0 rounded-md border border-border px-2 text-xs font-semibold hover:bg-foreground/[0.04] disabled:opacity-50"
          disabled={sending || !text.trim()}>{msg.messages_dm_questions_ask()}</button
        >
      </form>
      {#if asked}
        <p
          class="px-2 py-1 text-xs text-muted-foreground"
          role="status"
          data-testid="messages-dm-questions-asked"
        >
          {msg.messages_dm_questions_asked({ name: person.name })}
        </p>
      {/if}
      {#if error}
        <p
          class="px-2 py-1 text-xs text-destructive"
          role="alert"
          data-testid="messages-dm-questions-error"
        >
          {error}
        </p>
      {/if}
      <a
        href={resolve('/m/memory/questions')}
        class="block rounded-md px-2 py-1.5 text-xs text-muted-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="messages-dm-questions-all">{msg.messages_dm_questions_open_all()}</a
      >
    </div>
  {/if}
</div>
